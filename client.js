window.__ModuleLoader__.load({
  id: 'dsh-view-balance',
  factory(require) {
    'use strict';

    // Two items appended to the composer dock row: balance and lifetime spend.
    // It adds an item and never replaces the native statistics, so everything
    // stays on one line. Type is inherited so it matches the row exactly.
    const React = require('react');

    // Relative on purpose: the app is mounted at the origin root and the Host
    // serves this route on the Connection carrier under `/api`, which admits
    // the browser session itself. An absolute `/_dsh/...` route bypassed that
    // carrier and needed a host-side admission call that DSH 0.2.3 removed.
    const RPC_URL = 'api/dsh-view-balance/summary';
    const FALLBACK_USAGE_URL = 'https://platform.deepseek.com/usage';
    const REFRESH_MS = 60 * 1000;
    const STYLE_ID = 'dsh-view-balance-style';

    // Mirrors the native StatsPills CSS (read from dsh-client-ui-chat's
    // StatsPills.module.css): same secondary font-size token, same 20px line box,
    // same tertiary label colour and separator colour, same hover background.
    const CSS = [
      '.dsuc-root{display:inline-flex;align-items:center;gap:0;max-width:100%;min-width:0;',
      'padding:1px 8px;white-space:nowrap;',
      'font:inherit;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);',
      'line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));',
      'color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;',
      'text-decoration:none;cursor:pointer;border-radius:var(--dsw-radius-sm);}',
      '.dsuc-root:hover,.dsuc-root:focus-visible{color:var(--dsw-alias-label-secondary);}',
      '@media (hover: hover){.dsuc-root:hover{background:var(--dsw-alias-interactive-bg-hover);}}',
      '.dsuc-item{display:inline-flex;align-items:baseline;gap:4px;font:inherit;color:inherit;min-width:0;}',
      '.dsuc-label{min-width:0;overflow:hidden;text-overflow:ellipsis;}',
      '.dsuc-sep{color:var(--dsw-alias-separator-primary);margin:0 6px;}',
    ].join('');

    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head) return;
      const existing = document.getElementById(STYLE_ID);
      // A remount after a plugin update reuses the tag: refresh its text instead
      // of keeping the previous generation's rules.
      if (existing) {
        if (existing.textContent !== CSS) existing.textContent = CSS;
        return;
      }
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    // One warning per failure streak: a dead route must leave a trace in the
    // console instead of looking like a signed-out account.
    let warned = false;

    function money(balance) {
      if (!balance || !Number.isFinite(balance.total)) return '—';
      return (balance.currency === 'USD' ? '$' : '¥') + balance.total.toFixed(2);
    }

    function spendText(spend) {
      if (!spend || !Number.isFinite(spend.amount)) return '—';
      return (spend.currency === 'USD' ? '$' : '¥') + spend.amount.toFixed(2);
    }

    function item(key, label, value) {
      return React.createElement(
        'span',
        { className: 'dsuc-item', key: key },
        React.createElement('span', { className: 'dsuc-label' }, label),
        React.createElement('span', null, value),
      );
    }

    function UsageChip() {
      // status: loading | ready | stale (refresh failed, numbers kept) | failed
      const [state, setState] = React.useState({ status: 'loading', data: null, error: null });

      React.useEffect(() => {
        ensureStyles();
        let alive = true;
        let timer = null;

        const fail = (err) => {
          if (!alive) return;
          const message = String((err && err.message) || err || 'network');
          setState((prev) => ({
            status: prev.data ? 'stale' : 'failed',
            data: prev.data,
            error: message,
          }));
          if (!warned) {
            warned = true;
            console.warn('[dsh-view-balance] summary request failed:', message);
          }
        };

        const load = () => {
          let request;
          try {
            request = fetch(RPC_URL, {
              method: 'POST',
              credentials: 'same-origin',
              headers: {
                accept: 'application/json',
                'content-type': 'application/json',
              },
              body: '{}',
              cache: 'no-store',
            });
          } catch (err) {
            fail(err);
            return;
          }
          request
            .then((res) => {
              if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'network'));
              return res.json();
            })
            .then((next) => {
              if (!alive) return;
              warned = false;
              setState({ status: 'ready', data: next, error: null });
            })
            .catch(fail);
        };

        const onVisible = () => {
          if (document.visibilityState === 'visible') load();
        };

        load();
        timer = setInterval(load, REFRESH_MS);
        document.addEventListener('visibilitychange', onVisible);

        return () => {
          alive = false;
          if (timer) clearInterval(timer);
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, []);

      // Never render nothing: a chip that returns null on a failed request
      // disappears without a trace, which reads as "the feature is gone".
      const data = state.data;
      const balance = data ? data.balance : null;
      const usage = (data && data.usage) || {};
      const spend = usage.spend;
      const usageUrl = (data && data.links && data.links.usageUrl) || FALLBACK_USAGE_URL;

      const balanceText = balance ? money(balance) : state.status === 'loading' ? '…' : '—';
      const spendValue = spendText(spend);

      const title = [];
      title.push(
        '余额：' + (balance
          ? money(balance) + '（' + balance.currency + '）'
          : state.status === 'loading' ? '读取中…' : '未取到（账号未登录或服务缺席）'),
      );
      if (data) {
        title.push('累计花费：' + spendValue);
        title.push(
          '统计范围：' + (usage.firstDay || '—') + ' → ' + (usage.lastDay || '—') +
            '，' + (usage.days || 0) + ' 天 / ' + (usage.sessions || 0) + ' 个会话',
        );
        title.push('按 DeepSeek 官方峰谷价折算，缓存读取与未命中输入分别计价；不含赠送额度差异。');
      }
      if (state.status === 'stale') {
        title.push('本次刷新失败（' + state.error + '），显示上次成功的结果。');
      } else if (state.status === 'failed') {
        title.push('刷新失败：' + state.error + '。点击仍可打开用量页。');
      }
      title.push('点击打开用量页：' + usageUrl);

      const openUsage = (event) => {
        event.preventDefault();
        event.stopPropagation();
        // Same call the app itself uses for external links.
        window.open(usageUrl, '_blank', 'noopener,noreferrer');
      };

      return React.createElement(
        'a',
        {
          className: 'dsuc-root',
          href: usageUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          title: title.join('\n'),
          'aria-label': '余额 ' + balanceText + '，累计花费 ' + spendValue + '；点击打开用量页',
          onClick: openUsage,
          'data-dsh-view-balance': '1',
          'data-state': state.status,
        },
        item('bal', '余额', balanceText),
        React.createElement('span', { className: 'dsuc-sep', key: 'sep' }, '·'),
        item('spent', '累计', spendValue),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            // A distinct id: contributes an item to the dock row instead of
            // shadowing the native occupants (`activity` order 0, `usage` order 1).
            { name: 'conversation.composer.dock', id: 'view-balance', order: 5 },
            UsageChip,
          ),
        );
      },
    };
  },
});
