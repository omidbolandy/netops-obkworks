# obk NetOps

<p align="center">
  <strong>A Structured Approach to Network Infrastructure Management</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Vue.js-3.5.45-42b883?logo=vuedotjs&logoColor=white" alt="Vue.js" />
  <img src="https://img.shields.io/badge/Node.js-24.x-339933?logo=nodedotjs&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/Express-5.3.0-000000?logo=express&logoColor=white" alt="Express" />
  <img src="https://img.shields.io/badge/PostgreSQL-Neon-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL on Neon" />
  <img src="https://img.shields.io/badge/JavaScript-ESM-F7DF1E?logo=javascript&logoColor=black" alt="JavaScript" />
  <img src="https://img.shields.io/badge/Status-In%20Development-blue" alt="Development Status" />
</p>

**obk NetOps** is a network infrastructure management and documentation platform designed to bring structure, consistency, and clarity to network infrastructure information.

It provides a centralized workspace for recording network assets, organizing their relationships, and maintaining structured technical documentation.

The platform focuses on infrastructure documentation and management. It is not a live network monitoring or automatic discovery system.

## Why obk NetOps?

Network infrastructure consists of interconnected components, including sites, devices, interfaces, IP addresses, VLANs, racks, and physical connections. Managing these elements independently can make it difficult to maintain a consistent and reliable view of the environment.

obk NetOps addresses this challenge through a structured approach to infrastructure information management.

### Key benefits

- **Centralized documentation:** Keep infrastructure records organized within a single management workspace.
- **Structured relationships:** Record connections between sites, devices, interfaces, VLANs, IP assignments, and physical infrastructure.
- **Improved visibility:** Use dashboard, reporting, and topology views to understand recorded infrastructure information.
- **Consistent information management:** Maintain related technical records through dedicated management areas rather than disconnected documents.
- **Bilingual interface:** Work with Persian and English interface text, including right-to-left layout support.
- **Extensible architecture:** Use a separated frontend and backend architecture that provides a foundation for future development.

## Features

### Infrastructure management

- Site and location management.
- Device type and device management.
- Network interface management.
- Physical connection documentation.
- IP address and network prefix management.
- VLAN management and interface memberships.
- Rack and equipment placement records.

### Network visibility and reporting

- Network Topology view for visualizing recorded infrastructure relationships.
- Dashboard for an overview of managed information.
- Reporting views for accessing organized infrastructure data.

### Administration and access management

- User management.
- Role administration.
- Session management.
- Audit-log views.
- Frontend route protection and backend authorization.

### User experience

- English and Persian interface.
- Right-to-left layout support.
- Public product information pages.
- Protected management workspace.

The features above describe implemented application areas. Live monitoring, automatic device discovery, compliance certification, and third-party integrations are not currently claimed.

## Technology stack

Versions below are the locked versions in the repository's package lockfiles.

| Area                      | Technology                 | Version      |
| ------------------------- | -------------------------- | ------------ |
| Frontend                  | Vue                        | 3.5.45       |
| Frontend tooling          | Vite                       | 8.3.6        |
| CSS                       | Tailwind CSS               | 4.3.5        |
| State management          | Pinia                      | 4.1.0        |
| Routing                   | Vue Router                 | 5.4.0        |
| HTTP client               | Axios                      | 1.21.0       |
| Backend runtime/framework | Node.js / Express          | 24.x / 5.3.0 |
| Database                  | PostgreSQL on Neon         | 18           |
| Database driver           | `@neondatabase/serverless` | 1.2.0        |

## Architecture

obk NetOps uses a separated frontend and backend architecture:

- **Frontend:** Vue-based application responsible for the public website and protected management workspace.
- **Backend:** Express API responsible for application operations, request validation, authorization, and database access.
- **Database:** PostgreSQL hosted on Neon, accessed through the Neon serverless driver.

The frontend and backend have separate responsibilities. Frontend navigation guards improve the user experience, while actual authorization is enforced by the backend.

## Project structure

```text
.
├── public/                 Static public assets and SEO resources
├── src/
│   ├── api/                Frontend API client and API modules
│   ├── components/
│   │   ├── management/     Management workspace and pages
│   │   ├── public/         Public pages, layout, and navigation
│   │   └── shared/         Reusable interface components
│   ├── i18n/               English and Persian translations
│   ├── management/         Management view and domain helpers
│   ├── router/             Public and protected route definitions and guards
│   └── stores/             Pinia authentication and language state
└── server/
    ├── src/
    │   ├── controllers/    HTTP request handlers
    │   ├── database/       Database access and SQL migrations
    │   ├── middlewares/    Request validation and access middleware
    │   ├── repositories/   Persistence operations
    │   ├── routes/         API route definitions
    │   └── services/       Application operations
    └── test/               Backend tests
```

## Public pages and application routes

Public website routes do not require authentication.

The public website includes:

- Home
- Features
- About
- FAQ
- Privacy
- Contact
- Login

The `/app` route group contains the protected management workspace.

## Prerequisites

- Node.js 24.x, as specified by both package manifests.
- npm with support for the repository's lockfile version (lockfile version 3). The project does not pin a separate npm version.
- For local frontend development, the Vite server uses HTTPS at `https://localhost:5173` and requires local certificate files at `%LOCALAPPDATA%\obk-netops\certs\localhost.pem` and `%LOCALAPPDATA%\obk-netops\certs\localhost-key.pem`. These local certificates must remain outside the repository.

## Local development

Install frontend dependencies from the repository root:

```sh
npm ci
```

Start the frontend development server:

```sh
npm run dev
```

The frontend proxies `/api` to `http://127.0.0.1:3000` by default. In development, `API_PROXY_TARGET` can select another backend target.

In a separate terminal, install and start the backend:

```sh
cd server
npm ci
```

Copy `server/.env.example` to `server/.env` and configure local values privately.

Start the API:

```sh
npm run dev
```

The backend listens on port 3000 by default. Configure `APP_ORIGIN` to match the browser-facing HTTPS origin when using login and CSRF-protected requests.

## API overview

The Express API is mounted at `/api/v1`.

Implemented route groups cover:

- Authentication and sessions.
- Health.
- Sites, device types, devices, and interfaces.
- IP assignments, network prefixes, and IP addresses.
- VLANs and interface memberships.
- Racks and equipment placements.
- Physical connections and topology.
- Dashboard and reports.
- Users and audit logs.

The API health endpoint is:

```http
GET /api/v1/health
```

### Environment configuration

The backend sample file documents these variables:

| Variable              | Purpose                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `NODE_ENV`            | Selects the application environment.                                                               |
| `PORT`                | Backend listening port; defaults to 3000.                                                          |
| `APP_ORIGIN`          | HTTPS browser origin used for origin validation.                                                   |
| `DATABASE_URL`        | Backend runtime database connection; database-backed operations require it.                        |
| `DBMATE_DATABASE_URL` | Database connection used by dbmate tooling, when that tooling is separately authorized and needed. |
| `AUTH_RATE_LIMIT_HMAC_KEY` | Required 32-byte key, encoded as 64 hexadecimal characters, used to derive login rate-limit identifiers. |
| `AUTH_RATE_LIMIT_HMAC_PREVIOUS_KEY` | Optional, distinct previous key used during a controlled key rotation. |

Do not commit local `.env` files or place credentials in frontend-exposed `VITE_` variables. The frontend currently uses a same-origin API path and does not require a frontend `.env` file for its default setup.

## Build and tests

From the repository root:

```sh
npm run build
npm test
npm run preview
```

- `npm run build` creates the Vite production frontend in `dist/` and copies files from `public/`.
- `npm test` runs the frontend's configured Node.js test files.
- `npm run preview` serves the built frontend locally.

The backend has a separate test script:

```sh
cd server
npm test
```

This runs the backend's Node.js test suite.

Build and test commands do not provision a database or apply migrations.

## Deployment overview

`vercel.json` configures separate frontend and backend services, routes `/api/*` to the backend before the frontend service, and defines explicit frontend rewrites for public pages and `/app` paths.

The backend service is rooted at `server/`, with its configured entry point at `src/app.js`.

Repository deployment configuration does not establish that a deployment is live or that any hosting project is connected.

## Project website

Visit the obk NetOps project online:

[![obk NetOps](https://img.shields.io/badge/obk%20NetOps-Visit%20Website-2563EB?style=flat&logo=googlechrome&logoColor=white)](https://netops.obkworks.tr)  
`https://netops.obkworks.tr`

## License & Permissions

obk NetOps is proprietary software. All rights are reserved by the copyright holder.

Interested in using, licensing, adapting, or collaborating on this project?

**Please contact me to discuss permission and licensing options before using, copying, modifying, or distributing any part of this project.**

### Contact & Connect

[![Email](https://img.shields.io/badge/Email-Contact%20Me-EA4335?style=flat&logo=gmail&logoColor=white)](mailto:omidbolandy@gmail.com)  
`omidbolandy@gmail.com`

[![GitHub](https://img.shields.io/badge/GitHub-Profile-181717?style=flat&logo=github&logoColor=white)](https://github.com/omidbolandy)  
`https://github.com/omidbolandy`

[![LinkedIn](https://img.shields.io/badge/LinkedIn-Connect-0A66C2?style=flat&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/omid-bolandy)  
`https://www.linkedin.com/in/omid-bolandy`

[![Telegram](https://img.shields.io/badge/Telegram-Message-26A5E4?style=flat&logo=telegram&logoColor=white)](https://t.me/obkWorksBot)  
`https://t.me/obkWorksBot`

### Personal Website

[![obk Works](https://img.shields.io/badge/obk%20Works-Personal%20Website-2563EB?style=flat&logo=googlechrome&logoColor=white)](https://www.obkworks.tr)  
`https://www.obkworks.tr`

---

<p align="center">
  Copyright © 2026 <strong>obk NetOps</strong>. All rights reserved.
</p>
