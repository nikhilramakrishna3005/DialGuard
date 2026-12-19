# Deployment checklist

The demo is live at https://dial-guard.vercel.app/. Follow these steps to set it up again elsewhere, in order: Vercel deploys as soon as it is connected, so the database and settings come first.

## 1. GitHub

- [ ] Choose private or public. A public repository also shows the author email in every commit.
- [ ] Create an empty repository, then:

```sh
git switch main
git merge --ff-only feature/phase-5-release-hardening
git remote add origin <repository URL>
git push -u origin main
```

## 2. Neon

- [ ] Use the `production` branch. Check that it holds nothing you need.
- [ ] Copy its **direct** (non-pooled) connection string and note its region.
- [ ] In one terminal (zsh), load it without showing it or saving it in shell history. It takes priority over `.env.local` there:

```sh
read -rs "DATABASE_URL?Production connection string: " && export DATABASE_URL
```

- [ ] Print the branch id, and compare it with the production branch in the Neon console. Stop if it differs:

```sh
node -e 'const { Pool, neonConfig } = require("@neondatabase/serverless"); neonConfig.webSocketConstructor = require("ws"); const p = new Pool({ connectionString: process.env.DATABASE_URL }); p.query("select current_setting($$neon.branch_id$$) as id").then((r) => console.log(r.rows[0].id)).finally(() => p.end())'
```

- [ ] Migrate, seed, then clear the variable:

```sh
npm run db:migrate
npm run db:seed
unset DATABASE_URL
```

On an empty database the seed reports 2 `organizations` and 0 `demo_workspaces`. Both commands are safe to repeat. Never run `db:migrate:test` or any tests against production.

## 3. Vercel

- [ ] Import the repository, but add the settings before the first deploy. Give them to the **Production** environment only, marked sensitive:

| Variable | Value |
|---|---|
| `DATABASE_URL` | The production connection string |
| `DEMO_MODE` | `true` |
| `DEMO_ACCESS_CODE` | New: `openssl rand -base64 15` |
| `DEMO_SESSION_SECRET` | New: `openssl rand -base64 48` |

- [ ] Don't set `TEST_DATABASE_URL`, and don't reuse local values. Without these settings, preview deployments stay closed.
- [ ] Set the function region to the one nearest the Neon region. Keep the default build command, and Node.js 20.9 or later.
- [ ] Deploy.

## 4. Check the live site

- [ ] In a private window, `/`, `/scenarios` and `/history` lead to `/enter`.
- [ ] `/api/contacts` gives 401, and `/api/health` gives `"database":"not_checked"`.
- [ ] A wrong code is refused. The right code opens Dial, and a refresh keeps the workspace.
- [ ] Simulate a call and find it in History. A second private window doesn't show it.
- [ ] While signed in, `/api/health` gives `"database":"ok"`.

## Turning it off

Set `DEMO_MODE=false` and redeploy, because Vercel applies settings only to new deployments. To end every session but stay open, change `DEMO_ACCESS_CODE` and redeploy. Earlier deployments keep their old settings at their own URLs, so delete those deployments too.

Storage can't grow without limit: 200 full workspaces take roughly 200 MB. [Development and reference](development.md#access-and-visitor-workspaces) explains the limits and what happens when they are reached.
