import process from 'node:process';

// Windows cannot deliver a POSIX SIGINT through child.kill(). Exercise the
// installed signal handler through IPC in the test child instead.
process.once('message', (message) => {
    if (message === 'test-sigint') {
        process.emit('SIGINT');
    }
    if (process.connected) process.disconnect();
});
