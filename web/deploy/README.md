# Cortexa (MDHub) CI/CD (cortexa.appitome.au)

```
 git push main ──► GitHub Actions "MDHub CI"            Home PC (Docker Desktop)
                   server: typecheck + vitest + build   Scheduled task "MDHub AutoDeploy" (every 2 min)
                   client: vitest + build                 git fetch  C:\docker\mdhub\src
                   docker: image build + /api/health      ├─ new commit touching web/?  no → record, done
                          │                               ├─ CI success for that SHA?   no → wait / skip
                          └──── status (public API) ─────►├─ backup mdhub-data volume  → backups\
                                                          ├─ tag mdhub:latest → mdhub:rollback
                                                          ├─ docker compose up -d --build
                                                          └─ healthy? yes → done | no → roll back
 Browser ──► Cloudflare ──► Cloudflared (Windows service, token) ──► localhost:3040 ──► container mdhub
```

## Why pull-based CD instead of a self-hosted runner

| Option | Verdict |
| --- | --- |
| GitHub self-hosted runner on this PC | The repo is **public**; GitHub warns that fork PRs can run code on self-hosted runners. It's also a second always-on service to maintain. |
| Webhook → listener exposed through the tunnel | Needs a new public endpoint plus secret handling, for little gain. |
| Build in Actions → push to GHCR → Watchtower | Adds a registry and image auth, and Watchtower doesn't gate on tests or roll back. |
| **CI in Actions + pull agent on the PC (chosen)** | Outbound only, so it works unchanged behind Cloudflare Tunnel. Tests gate every deploy, data is backed up first, rollback is automatic, and no secrets are stored in GitHub. Cost: up to ~2 min plus CI time before a commit goes live. |

## Layout on the PC

| Path | What |
| --- | --- |
| `C:\docker\mdhub\src` | Deploy clone of the repo. Don't edit here; your dev folder stays separate. `web\.env` here holds the live settings. |
| `C:\docker\mdhub\bin\mdhub-autodeploy.ps1` | Installed copy of the agent. Code in a fetched commit is never run as the deployer. |
| `C:\docker\mdhub\state\autodeploy.log` | Deploy log. `deployed.sha`, `failed.sha` and `pending.sha` hold state. |
| `C:\docker\mdhub\backups` | `mdhub-data` volume backups taken before each deploy (last 10 kept). |

## Everyday use

- **Ship:** merge or push to `main`. Watch the Actions tab, then `Get-Content C:\docker\mdhub\state\autodeploy.log -Tail 20`.
- **Deploy now** (don't wait for the timer): `Start-ScheduledTask 'MDHub AutoDeploy'`
- **Emergency deploy without CI:** `powershell -File C:\docker\mdhub\bin\mdhub-autodeploy.ps1 -SkipCiGate -Force`
- **Pause deploys:** `Disable-ScheduledTask 'MDHub AutoDeploy'` (resume with `Enable-ScheduledTask`).
- **CI failed?** The agent keeps checking: click *Re-run failed jobs* on GitHub (or push a fix) and it deploys once CI is green.
- **Deploy failed its health check?** It rolls back, and that commit is skipped until a newer one lands on `main`. Fix forward, or use `-Force` to retry.
- **Change live settings:** edit `C:\docker\mdhub\src\web\.env`, then run the agent with `-Force` (or `docker compose up -d` in that folder).
- **Update the agent itself:** edit `web/deploy/mdhub-autodeploy.ps1`, then re-run `install-autodeploy.ps1`.
- **Restore data:** stop the container, then  
  `docker run --rm -v mdhub-data:/data -v C:\docker\mdhub\backups:/b alpine sh -c "rm -rf /data/* /data/.[!.]* ; tar xzf /b/<file>.tgz -C /data"`  
  then start it again.

## Install / reinstall

```powershell
cd C:\Users\proda\source\repos\MyMDEditor\web\deploy
powershell -ExecutionPolicy Bypass -File .\install-autodeploy.ps1 -Cutover
```

The task runs as your user while you're logged in. That matches Docker Desktop, which also only runs while you're logged in.

## Optional

- Set the user env var `MDHUB_GITHUB_TOKEN` (a read-only fine-grained token) if you ever hit GitHub's anonymous API limit of 60 requests/hour. The agent only calls the API while a new commit is waiting.
- Branch protection on `main` requiring "MDHub CI" keeps broken PRs from merging in the first place.
