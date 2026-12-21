# dsh-View balance

![dsh-View balance icon](icon.svg)

A compact status chip for DeepSeek Harness (DSH) that shows your DeepSeek account balance and estimated lifetime spend right in the composer dock, next to the built-in usage statistics.

## Features

- **Balance** — the real account balance from the Host's `deepseekAccount` service (recharge + bonus wallets, CNY or USD).
- **Lifetime spend** — an estimate of the cost of all local sessions, calculated from the persisted session projection cache with DeepSeek's official peak / off-peak per-million-token prices.
- **Hover details** — date range, days and sessions counted, pricing note, and refresh status.
- **Click to open** — opens the account provider's usage page.
- **Never disappears silently** — while loading it shows a placeholder; if a refresh fails it keeps the last good numbers and records the failure.

## Where it appears

In the composer dock row (the ambient line under the message input), right after the native activity and usage entries:

```
余额 ¥0.00 · 累计 ¥0.00
```

The labels are Chinese; the values use the wallet's currency symbol.

## Data and privacy

- The balance is fetched by the Host through DSH's own DeepSeek account service. This plugin never reads or stores your credentials.
- The lifetime total is computed locally from `$DSH_HOME/storages/session_projcache/sessions/*.json`, the persisted DSH session projection cache. Nothing is uploaded by this plugin; it adds no model requests and does not collect telemetry.
- The plugin is read-only: it does not write files, mutate sessions, or change settings.
- Pricing follows DeepSeek's official CNY table: `deepseek-flash` peak cache-hit 0.04 / cache-miss 2.0 / output 8.0 per million tokens (off-peak half price); `deepseek-v4-pro` and `deepseek-chat` are mapped as well. The result is an estimate and does not account for bonus-credit differences. Forked sessions are skipped so forked history is not counted twice.
- When no account is signed in or the values are unavailable, the chip shows `—`.

## Compatibility

- DeepSeek Harness 0.3.x Web / Desktop profiles (tested on 0.3.0-rc.4).
- The Host needs the `connection.fetch` carrier and the `deepseekAccount` service, both present in the standard Web / Desktop profile.
- No `engines.dsh` bound is declared, so the package still loads on newer DSH versions and falls back to placeholders instead of being skipped.

## Install

From the DSH plugin market: open **Plugins → Discover**, search for **dsh-View balance**, and install.

From this repository: clone it into a directory and add that directory with **Plugins → Add plugin**.

## Route

The Host mounts one authenticated Fetch route on the Connection carrier:

```
POST /api/dsh-view-balance/summary
```

The carrier checks the browser session cookie, Host/Origin, and owner admission before the handler runs. The browser calls it with a relative URL so the plugin also works behind a path prefix.

## License

MIT
