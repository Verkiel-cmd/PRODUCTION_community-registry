Required Notice: Copyright (c) 2026 Verkiel-cmd (https://github.com/Verkiel-cmd)

# PolyForm Strict License 1.0.0

<https://polyformproject.org/licenses/strict/1.0.0>

## Acceptance

In order to get any license under these terms, you must agree to them as both strict obligations and conditions to all your licenses.

## Copyright License

The licensor grants you a copyright license for the software to do everything you might do with the software that would otherwise infringe the licensor's copyright in it for any permitted purpose, other than distributing the software or making changes or new works based on the software.

## Patent License

The licensor grants you a patent license for the software that covers patent claims the licensor can license, or becomes able to license, that you would infringe by using the software.

## Noncommercial Purposes

Any noncommercial purpose is a permitted purpose.

## Personal Uses

Personal use for research, experiment, and testing for the benefit of public knowledge, personal study, private entertainment, hobby projects, amateur pursuits, or religious observance, without any anticipated commercial application, is use for a permitted purpose.

## Noncommercial Organizations

Use by any charitable organization, educational institution, public research organization, public safety or health organization, environmental protection organization, or government institution is use for a permitted purpose regardless of the source of funding or obligations resulting from the funding.

## Fair Use

You may have "fair use" rights for the software under the law. These terms do not limit them.

## No Other Rights

These terms do not allow you to sublicense or transfer any of your licenses to anyone else, or prevent the licensor from granting licenses to anyone else.  These terms do not imply any other licenses.

## Patent Defense

If you make any written claim that the software infringes or contributes to infringement of any patent, your patent license for the software granted under these terms ends immediately. If your company makes such a claim, your patent license ends immediately for work on behalf of your company.

## Violations

The first time you are notified in writing that you have violated any of these terms, or done anything with the software not covered by your licenses, your licenses can nonetheless continue if you come into full compliance with these terms, and take practical steps to correct past violations, within 32 days of receiving notice.  Otherwise, all your licenses end immediately.

## No Liability

***As far as the law allows, the software comes as is, without any warranty or condition, and the licensor will not be liable to you for any damages arising out of these terms or the use or nature of the software, under any kind of legal claim.***

## Definitions

The **licensor** is the individual or entity offering these terms, and the **software** is the software the licensor makes available under these terms.

**You** refers to the individual or entity agreeing to these terms.

**Your company** is any legal entity, sole proprietorship, or other kind of organization that you work for, plus all organizations that have control over, are under the control of, or are under common control with that organization.  **Control** means ownership of substantially all the assets of an entity, or the power to direct its management and policies by vote, contract, or otherwise.  Control can be direct or indirect.

**Your licenses** are all the licenses granted to you for the software under these terms.

**Use** means anything you do with the software requiring one of your licenses.

# Community Service Registry

## Table of Contents
1. [Overview](#1-overview)
2. [Usage & Scope](#2-usage--scope)
3. [What It Does](#3-what-it-does)
4. [Architecture](#4-architecture)
5. [Technology Stack](#5-technology-stack)
6. [Deployment & Verification](#6-deployment--verification)
7. [Related Repositories](#7-related-repositories)
8. [Maintainer](#8-maintainer)
9. [License](#9-license)

## 1. Overview
Full-stack service and infrastructure request tracking application for community/barangay workflows.

## 2. Usage & Scope
Source-available portfolio/demonstration repository under PolyForm Strict License 1.0.0 (`LICENSE.md`). Non-commercial use only; no unauthorized redistribution or derivatives.

## 3. What It Does
- Tracks service and structural/infrastructure requests.
- Supports authentication and structured record management.

## 4. Architecture
- Server & Auth: `server.js` and `Auth_section/`.
- Data & UI: `models/`, `public/`, ESLint, and `index.test.js`.

## 5. Technology Stack
- Languages: JavaScript, HTML, CSS
- Tooling: ESLint, GitHub Actions
- Hosting Targets: Netlify, Render, MongoDB

## 6. Deployment & Verification
- Target deployment: `community-registry.netlify.app`
- Local check: install dependencies, set DB/auth/CORS/CSRF env vars, and run `index.test.js` + lint.

## 7. Related Repositories
- Standalone full-stack repository (no separate frontend/backend split repo listed).

## 8. Maintainer
Verkiel-cmd — https://github.com/Verkiel-cmd

## 9. License
PolyForm Strict License 1.0.0 (see `LICENSE.md`).

---

### 🔍 Current Hosting Free Trial Status:
| Platform  | Status         |
|-----------|----------------|
| Mongo DB     | ✅ Running    |
| Render    | ✅ Running    |      
| Netlify   | ✅ Running    |      

---

## 🚀 Live Demo
### You can view and interact with the live deployment here!
[community-registry.netlify.app](https://community-registry.netlify.app/) 👈
