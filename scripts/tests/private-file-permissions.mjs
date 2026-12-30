import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import process from 'node:process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

// Check actual file ACL entries on Windows. POSIX mode bits reported by
// Node on Windows do not describe NTFS access. This checks the file DACL,
// including inherited entries, and does not claim a full effective-access
// or parent-directory security assessment.
export async function assertPrivateFilePermissions(path, protectedAcl = false) {
    if (process.platform !== 'win32') {
        assert.equal((await stat(path)).mode & 0o777, 0o600);
        return;
    }
    const script = `
        $ErrorActionPreference = 'Stop'
        $acl = [System.IO.File]::GetAccessControl($env:PFO_TEST_ACL_PATH)
        $raw = [System.Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
        $sidType = [System.Security.Principal.SecurityIdentifier]
        $rules = @($acl.GetAccessRules($true, $true, $sidType) | ForEach-Object {
            @{ sid = $_.IdentityReference.Value; allow = ($_.AccessControlType -eq 'Allow'); rights = [int]$_.FileSystemRights }
        })
        @{ owner = $acl.GetOwner($sidType).Value
           user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
           protectedAcl = $acl.AreAccessRulesProtected
           hasDacl = ($null -ne $raw.DiscretionaryAcl)
           rules = $rules } | ConvertTo-Json -Depth 5 -Compress
    `;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        env: {
            ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PSMODULEPATH')),
            PFO_TEST_ACL_PATH: path,
        },
        windowsHide: true,
    });
    const acl = JSON.parse(stdout);
    const trusted = new Set([acl.user, acl.owner, 'S-1-5-18', 'S-1-5-32-544']);
    assert.ok([acl.user, 'S-1-5-18', 'S-1-5-32-544'].includes(acl.owner), 'Unexpected file owner');
    assert.ok(acl.hasDacl, 'A null DACL grants unrestricted access');
    if (protectedAcl) {
        assert.ok(acl.protectedAcl, 'Expected a protected DACL');
        assert.ok(acl.rules.some((rule) => rule.allow && rule.sid === acl.user && (rule.rights & 3) === 3));
        assert.ok(acl.rules.every((rule) => !rule.allow || trusted.has(rule.sid)));
    }
    for (const rule of acl.rules) {
        // A specific application-container SID is scoped to one package.
        const packageSid = /^S-1-15-2-\d+(?:-\d+){6}$/.test(rule.sid);
        const dataRights = 0x00000001 | 0x00000002 | 0x00000004 | 0x00010000 | 0x00040000 | 0x00080000;
        assert.ok(!rule.allow || !(rule.rights & dataRights) || trusted.has(rule.sid) || packageSid,
            'File grants data or modification access to an unexpected principal');
    }
}
