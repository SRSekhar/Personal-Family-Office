# PFO OS Architecture

> Status note (Mission R, 2026-12-28): quant/AI/workforce/automation
> architecture as integrated through Day 8 (main `6b57c6ce`, Day 9
> PR #628 merged, main `3173c442`) is in
> `docs/architecture/MISSION-R-QUANT-PLATFORM.md`; release
> classification is in
> `docs/product/MISSION-R-RELEASE-READINESS-2026-12-28.md` and the
> product assessment. The aspirational layout below remains
> historical (see Mission 7 note).
>
> Status note (Mission 7, 2026-12-01): this document describes an aspirational
> layout (`data/`, `reports/`, `templates/`, `.ai/`, an Application layer) that
> does not match the repository as built. The grounded map of the actual
> packages, stores, server routes and workflows on main `5a008a48` is
> `docs/architecture/mission7-architecture-map.md`, with the cross-package
> contracts in `docs/architecture/mission7-contracts.md`. Treat those two
> documents as authoritative for Mission 7 work; this file is retained for
> history and is not being rewritten in this mission.

## Purpose

This document defines the architecture of PFO OS.

It serves as the authoritative reference for all contributors and AI assistants.

---

# Architectural Goals

- Maintainable
- Modular
- Testable
- AI-native
- Long-lived
- Extensible

---

# Architectural Principles

- Clean Architecture
- Domain Driven Design (DDD)
- SOLID Principles
- Separation of Concerns
- Single Source of Truth
- Composition over Inheritance
- Convention over Configuration

---

# High-Level Architecture

```
Presentation
      │
Application
      │
Domain
      │
Infrastructure
      │
Data
```

Dependencies always point downward.

Business rules never depend on presentation technologies.

---

# Repository Structure

```
apps/
packages/
docs/
data/
reports/
scripts/
templates/
.ai/
```

---

# Layer Responsibilities

## Presentation

Responsible for user interaction.

Examples:

- Dashboard
- Reports
- CLI

---

## Application

Coordinates workflows.

Contains:

- Report Generation
- Analytics
- Recommendation Services
- Import/Export

---

## Domain

Contains business logic.

Examples:

- Investment
- Portfolio
- Property
- Insurance
- Goal
- Loan

No UI code.

No infrastructure code.

---

## Infrastructure

Technical implementations.

Examples:

- File IO
- JSON Storage
- PDF Generation
- Excel Export

---

## Data

Persistent repository data.

Examples:

- JSON
- Markdown
- Images

---

# Engineering Standards

- TypeScript only
- pnpm workspaces
- Conventional Commits
- Semantic Versioning
- GitHub Flow

---

# AI Principles

AI assists development.

The repository remains the permanent source of truth.

AI never replaces documented architecture.

---

# Future Architecture

Planned packages:

```
packages/
    core
    analytics
    calculators
    recommendations
    reporting
    shared
    models
```

---

# Revision History

| Version | Description |
|----------|-------------|
| 0.1.0 | Initial Architecture |