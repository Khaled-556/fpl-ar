'use strict';

(function () {
  const form = document.getElementById('team-form');
  const input = document.getElementById('team-id');
  const submitBtn = document.getElementById('submit-btn');
  const result = document.getElementById('result');
  const STORAGE_KEY = 'fplar:last-team';

  const num = (n) => (n == null || Number.isNaN(n) ? '—' : new Intl.NumberFormat('en-US').format(n));
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clock = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('ar-EG', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
  };

  function skeleton(message) {
    result.innerHTML = `
      <div class="card">
        <p class="hint" style="margin:0 0 12px">${esc(message || 'بجيب الداتا...')}</p>
        <div class="skel"><div></div><div></div><div></div></div>
      </div>
      <div class="card">
        <div class="skel"><div></div><div></div><div></div><div></div><div></div></div>
      </div>`;
  }

  function errorCard(message, retryable, code) {
    result.innerHTML = `
      <div class="notice error">
        <h4>ما قدرتش أجيب الفريق</h4>
        <p>${esc(message)}</p>
        ${retryable ? '<button type="button" class="ghost" id="retry-btn">جرّب تاني</button>' : ''}
        ${code === 'not_found' ? '<p class="hint">الرقم بيتلاقى في آخر لينك صفحة Points، شكله كده: <code>/entry/<b>3966101</b>/event/18</code></p>' : ''}
      </div>`;
    const retry = document.getElementById('retry-btn');
    if (retry) retry.addEventListener('click', () => load(input.value.trim()));
  }

  function playerRow(p) {
    const posClass = { 1: 'gk', 2: 'def', 3: 'mid', 4: 'fwd' }[p.elementType] || '';
    const tags = [];
    if (p.isCaptain) tags.push('<span class="tag c">C</span>');
    if (p.isVice) tags.push('<span class="tag v">VC</span>');
    if (p.statusLabel) tags.push(`<span class="tag inj" title="${esc(p.news || p.statusLabel)}">${esc(p.statusLabel)}</span>`);

    const sub = [];
    if (p.opponent) sub.push(`${p.home ? 'ضد' : 'خارج'} ${esc(p.opponent)}`);
    if (p.minutes > 0) sub.push(`${p.minutes} دقيقة`);
    else if (p.fixtureFinished) sub.push('ما لعبش');
    else sub.push('لسه ما لعبش');
    if (p.goals) sub.push(`${p.goals} هدف`);
    if (p.assists) sub.push(`${p.assists} صناعة`);
    if (p.bonus) sub.push(`${p.bonus} بونص`);

    const pointsLabel = p.isCaptain ? 'كابتن' : p.multiplier === 0 ? 'بنش' : '';
    return `
      <div class="player ${p.onBench ? 'bench' : ''}">
        <span class="badge ${posClass}">${esc(p.positionShort)}</span>
        <div class="p-main">
          <div class="p-name">${esc(p.name)} ${tags.join('')}</div>
          <div class="p-sub">${sub.join(' · ')}</div>
        </div>
        <div class="p-pts ${p.points === 0 ? 'zero' : ''} ${p.isCaptain ? 'cap' : ''}">
          ${num(p.points)}${pointsLabel ? `<small>${pointsLabel}</small>` : ''}
        </div>
      </div>`;
  }

  function picksCard(data) {
    if (data.flags.noPicks) {
      return `
        <div class="card">
          <div class="card-title"><h3>التشكيلة</h3></div>
          <p class="empty">مفيش تشكيلة محفوظة للجولة دي. لو الموسم لسه ما بدأش أو لسه ما اخترتش فريقك، التشكيلة هتظهر أول ما تحفظها على الموقع الرسمي.</p>
        </div>`;
    }
    const groups = [
      { type: 1, label: 'حراسة المرمى' },
      { type: 2, label: 'خط الدفاع' },
      { type: 3, label: 'خط الوسط' },
      { type: 4, label: 'الهجوم' },
    ];
    const starters = data.starters || [];
    const body = groups
      .map((g) => {
        const players = starters.filter((p) => p.elementType === g.type);
        if (!players.length) return '';
        return `<div class="pos-group"><div class="pos-head"><span>${g.label}</span></div>${players.map(playerRow).join('')}</div>`;
      })
      .join('');
    const bench = (data.bench || []).map(playerRow).join('');
    return `
      <div class="card">
        <div class="card-title"><h3>التشكيلة — ${esc(data.formation)}</h3><span class="dim">${num(starters.length)} لاعب أساسي</span></div>
        ${body}
        <div class="pos-group" style="margin-top:16px">
          <div class="pos-head"><span>البنش</span></div>
          ${bench}
        </div>
      </div>`;
  }

  function statsCard(data) {
    const l = data.live;
    const official =
      l.officialPoints != null && l.officialPoints !== l.points
        ? `<span class="sub">الرسمي: ${num(l.officialPoints)}</span>`
        : '<span class="sub">مباشر</span>';
    return `
      <div class="card">
        <div class="team-head">
          <div>
            <h2 class="team-name">${esc(data.entry.teamName)}</h2>
            <p class="team-meta">
              ${esc(data.entry.managerName)}${data.entry.region ? ' · ' + esc(data.entry.region) : ''}
              ${data.entry.favouriteTeam ? ' · بيشجع ' + esc(data.entry.favouriteTeam) : ''}
            </p>
          </div>
          <div class="pills">
            <span class="pill">${esc(data.gw.name)}</span>
            ${l.activeChip ? `<span class="pill gold">${esc(l.activeChip)}</span>` : ''}
            <span class="pill muted">${data.gw.finished ? 'الجولة خلصت' : data.gw.started ? 'شغالة دلوقتي' : 'لسه ما بدأتش'}</span>
          </div>
        </div>

        <div class="stats" style="margin-top:16px">
          <div class="stat hero">
            <span class="k">النقاط المباشرة</span>
            <span class="v">${num(l.points)}</span>
            ${official}
          </div>
          <div class="stat">
            <span class="k">الترتيب العام</span>
            <span class="v">${num(l.overallRank)}</span>
            <span class="sub">آخر تحديث رسمي</span>
          </div>
          <div class="stat"><span class="k">ترتيب الجولة</span><span class="v">${num(l.eventRank)}</span></div>
          <div class="stat"><span class="k">إجمالي النقاط</span><span class="v">${num(l.totalPoints)}</span></div>
        </div>

        <div class="meta-row">
          <span>متوسط الجولة: <b>${num(data.gw.averagePoints)}</b></span>
          <span>أعلى نقاط: <b>${num(data.gw.highestPoints)}</b></span>
          <span>نقاط البنش: <b>${num(l.benchPoints)}</b></span>
          <span>تبديلات الجولة: <b>${num(l.eventTransfers)}</b></span>
          ${l.transferCost ? `<span>خصم التبديلات: <b class="val red">-${num(l.transferCost)}</b></span>` : ''}
          <span>البنك: <b>${l.bank != null ? l.bank.toFixed(1) : '—'}</b></span>
          <span>قيمة الفريق: <b>${l.squadValue != null ? l.squadValue.toFixed(1) : '—'}</b></span>
        </div>
      </div>`;
  }

  function autoSubsCard(data) {
    const a = data.autoSubs || { confirmed: [], estimated: [] };
    if (!a.confirmed.length && !a.estimated.length) return '';
    const rows = (list, cls) =>
      list
        .map(
          (s) => `
        <div class="row">
          <div class="swap"><span class="in">${esc(s.inName)}</span><span class="arrow">دخل مكان</span><span class="out">${esc(s.outName)}</span></div>
          <span class="val ${cls}">${s.confirmed ? 'مؤكد' : 'تقديري'}</span>
        </div>`
        )
        .join('');
    return `
      <div class="card">
        <div class="card-title"><h3>التبديلات التلقائية</h3></div>
        <div class="rows">${rows(a.confirmed, 'green')}${rows(a.estimated, '')}</div>
        <p class="hint">${a.estimated.length ? 'التقديري مبني على اللاعيبة اللي خلص ماتشها وما لعبتش. الرسمي بيظهر بعد ما الجولة تتقفل.' : 'دي التبديلات اللي الموقع طبّقها رسميًا.'}</p>
      </div>`;
  }

  function transfersCard(data) {
    const t = data.transfers || [];
    return `
      <div class="card">
        <div class="card-title"><h3>تبديلات ${esc(data.gw.name)}</h3><span class="dim">${t.length ? num(t.length) + ' تبديل' : 'مفيش'}</span></div>
        ${
          t.length
            ? `<div class="rows">${t
                .map(
                  (x) => `
              <div class="row">
                <div class="swap"><span class="in">${esc(x.inName)}</span><span class="arrow">←</span><span class="out">${esc(x.outName)}</span></div>
                <span class="val">${x.inCost != null ? x.inCost.toFixed(1) : '—'}</span>
              </div>`
                )
                .join('')}</div>`
            : '<p class="empty">ما عملتش تبديلات في الجولة دي.</p>'
        }
      </div>`;
  }

  function notices(data) {
    const out = [];
    if (data.flags.noPicks) {
      out.push(`
        <div class="notice warn">
          <h4>مفيش تشكيلة للجولة ${esc(data.gw.id || '')}</h4>
          <p>الفريق موجود، بس مفيش تشكيلة محفوظة للجولة دي. لو الجولة الجديدة لسه ما بدأتش، التشكيلة بتظهر بعد أول ديدلاين.</p>
        </div>`);
    } else if (!data.flags.gwStarted) {
      out.push(`
        <div class="notice warn">
          <h4>الجولة لسه ما بدأتش</h4>
          <p>دي تشكيلتك المحفوظة، والنقاط هتفضل صفر لحد أول ماتش. الديدلاين: ${clock(data.gw.deadline)}.</p>
        </div>`);
    }
    return out.join('');
  }

  function render(data) {
    const via = data.meta && data.meta.via ? data.meta.via.entry : null;
    result.innerHTML = `
      ${notices(data)}
      ${statsCard(data)}
      ${picksCard(data)}
      ${autoSubsCard(data)}
      ${transfersCard(data)}
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
        <span class="dim">آخر تحديث: ${clock(data.meta.fetchedAt)}${via === 'direct' ? '' : ' · عن طريق بروكسي'}</span>
        <button type="button" class="ghost" id="refresh-btn">تحديث</button>
      </div>`;
    const refresh = document.getElementById('refresh-btn');
    if (refresh) refresh.addEventListener('click', () => load(String(data.entry.id)));
  }

  let busy = false;

  async function load(rawId) {
    const id = window.FPL.parseTeamId(rawId);
    if (!id) {
      errorCard('رقم الفريق لازم يكون أرقام بس (مثال: 3966101).', false, 'invalid_id');
      return;
    }
    if (busy) return;
    busy = true;
    submitBtn.disabled = true;
    skeleton('بجيب الداتا من فانتازي... أول مرة ممكن تاخد كام ثانية.');

    try {
      const data = await window.FPL.fetchTeam(id);
      store.set(STORAGE_KEY, String(id));
      const url = new URL(window.location.href);
      url.searchParams.set('id', id);
      window.history.replaceState({}, '', url);
      render(data);
    } catch (err) {
      const code = err && err.code;
      if (code === 'not_found') {
        errorCard('مفيش فريق بالرقم ده. راجع الرقم من صفحة Points على موقع فانتازي الرسمي.', false, 'not_found');
      } else if (code === 'rate_limited') {
        errorCard('سيرفر فانتازي أو البروكسي رافض الطلبات دلوقتي. استنى دقيقة وجرّب تاني.', true, 'rate_limited');
      } else {
        errorCard(
          'مش قادر أوصل لداتا فانتازي. المتصفح بيمنع الطلب المباشر من السيرفر الرسمي، والبروكسي اللي بنستخدمه مش راضي يرد دلوقتي. جرّب تاني بعد شوية.',
          true,
          'upstream'
        );
      }
    } finally {
      busy = false;
      submitBtn.disabled = false;
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    load(input.value);
  });

  input.addEventListener('input', () => {
    input.value = input.value.replace(/[^\d]/g, '').slice(0, 9);
  });

  const params = new URLSearchParams(window.location.search);
  const initial = params.get('id') || store.get(STORAGE_KEY) || '';
  if (initial) {
    input.value = initial;
    load(initial);
  }
})();
