/* فانتازي بالعربي — طبقة البيانات
 * بتحاول تجيب الداتا من FPL API مباشرة، ولو المتصفح منعها (CORS) بتروح على بروكسي عام.
 * ملف واحد من غير أي مكتبات، بيشتغل في المتصفح وفي Node (للاختبار).
 */
(function (global) {
  'use strict';

  var API = 'https://fantasy.premierleague.com/api';
  var BOOT_KEY = 'fplar:boot:v1';
  var PROXY_KEY = 'fplar:proxy:v1';
  var BOOT_TTL = 12 * 60 * 60 * 1000; // bootstrap بيتغير ببطء، فبنخزنه 12 ساعة

  var POSITION_AR = { 1: 'حراسة', 2: 'دفاع', 3: 'وسط', 4: 'هجوم' };
  var POSITION_SHORT_AR = { 1: 'حارس', 2: 'مدافع', 3: 'وسط', 4: 'مهاجم' };
  var CHIP_AR = { wildcard: 'وايلد كارد', freehit: 'فري هيت', bboost: 'بينش بوست', '3xc': 'تريبل كابتن' };
  var STATUS_AR = { a: null, d: 'مشكوك فيه', i: 'مصاب', s: 'موقوف', u: 'غير متاح', n: 'غير مسجل' };

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(global.localStorage.getItem(key));
      global.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      return null;
    }
    return null;
  }

  function fromJinaText(text) {
    var trimmed = String(text).trim();
    if (trimmed.charAt(0) === '{') {
      try {
        var outer = JSON.parse(trimmed);
        if (outer && outer.data && typeof outer.data.content === 'string') return JSON.parse(outer.data.content);
        if (outer && typeof outer.content === 'string') return JSON.parse(outer.content);
        return outer;
      } catch (e) {
        /* مش الشكل ده، بنجرب الـ markdown */
      }
    }
    // jina بترجع عنوان ووصف قبل الـ JSON، فبنقطع من أول { لآخر }
    var start = text.indexOf('{');
    var end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('bad_proxy_body');
    return JSON.parse(text.slice(start, end + 1));
  }

  var ROUTES = {
    direct: function (path) {
      return { url: API + path, parse: function (res) { return res.json(); } };
    },
    jina: function (path) {
      return {
        url: 'https://r.jina.ai/' + API + path,
        parse: function (res) { return res.text().then(fromJinaText); },
      };
    },
    allorigins: function (path) {
      return {
        url: 'https://api.allorigins.win/raw?url=' + encodeURIComponent(API + path),
        parse: function (res) { return res.json(); },
      };
    },
  };

  var ORDER = ['direct', 'jina', 'allorigins'];
  var TIMEOUTS = { direct: 3500, jina: 20000, allorigins: 30000 };

  function preferredOrder() {
    var saved = store(PROXY_KEY);
    if (!saved || ORDER.indexOf(saved) < 0) return ORDER.slice();
    return [saved].concat(ORDER.filter(function (n) { return n !== saved; }));
  }

  function rememberRoute(name) {
    store(PROXY_KEY, name);
  }

  function fetchWithTimeout(url, ms) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, ms);
    var opts = { headers: { Accept: 'application/json' } };
    if (controller) opts.signal = controller.signal;
    return fetch(url, opts).then(
      function (res) { clearTimeout(timer); return res; },
      function (err) { clearTimeout(timer); throw err; }
    );
  }

  /** بيجيب endpoint واحد. بيرجع {data} أو بيرمي {code}. */
  function getJson(path, opts) {
    opts = opts || {};
    var order = preferredOrder();
    var failures = [];

    function attempt(i) {
      if (i >= order.length) {
        var err = new Error('all_routes_failed');
        err.code = opts.notFoundIsData ? 'upstream_error' : 'upstream_error';
        err.failures = failures;
        throw err;
      }
      var name = order[i];
      var route = ROUTES[name](path);
      return fetchWithTimeout(route.url, TIMEOUTS[name] || 20000).then(function (res) {
        if (res.status === 404) {
          var nf = new Error('not_found');
          nf.code = 'not_found';
          throw nf;
        }
        if (res.status === 429) {
          var rl = new Error('rate_limited');
          rl.code = 'rate_limited';
          throw rl;
        }
        if (!res.ok) throw new Error('http_' + res.status);
        return route.parse(res);
      }).then(function (data) {
        // البروكسي بيرجع صفحة الخطأ بتاعة الـ API كأنها نجاح
        if (data && typeof data === 'object' && data.detail && !data.picks && !data.elements && !data.teams && !data.events && !data.id && !Array.isArray(data)) {
          var nf2 = new Error('not_found');
          nf2.code = 'not_found';
          throw nf2;
        }
        rememberRoute(name);
        return { data: data, via: name };
      }).catch(function (err) {
        if (err && err.code === 'not_found') throw err;
        if (err && err.code === 'rate_limited') { failures.push(name + ':rate_limited'); return attempt(i + 1); }
        failures.push(name + ':' + (err && err.message ? err.message : 'error'));
        return attempt(i + 1);
      });
    }

    return attempt(0);
  }

  function getBootstrap(force) {
    if (!force) {
      var cached = store(BOOT_KEY);
      if (cached && cached.at && Date.now() - cached.at < BOOT_TTL && cached.data) {
        return Promise.resolve({ data: cached.data, via: 'cache' });
      }
    }
    return getJson('/bootstrap-static/').then(function (res) {
      try {
        store(BOOT_KEY, { at: Date.now(), data: res.data });
      } catch (e) { /* المتصفح رافض التخزين، مش مشكلة */ }
      return res;
    });
  }

  function parseTeamId(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!/^\d{1,9}$/.test(s)) return null;
    var n = Number(s);
    return Number.isInteger(n) && n >= 1 ? n : null;
  }

  function buildFixtureMap(fixtures, teamsById) {
    var map = {};
    (fixtures || []).forEach(function (f) {
      var home = teamsById[f.team_h];
      var away = teamsById[f.team_a];
      var finished = !!(f.finished || f.finished_provisional);
      map[f.team_h] = { opponent: away ? away.short_name : '?', home: true, finished: finished, started: !!f.started, scoreFor: f.team_h_score, scoreAgainst: f.team_a_score };
      map[f.team_a] = { opponent: home ? home.short_name : '?', home: false, finished: finished, started: !!f.started, scoreFor: f.team_a_score, scoreAgainst: f.team_h_score };
    });
    return map;
  }

  function deriveAutoSubs(picks, elementsById, fixtureByTeam, liveById, isDataChecked) {
    var confirmed = (picks.automatic_subs || []).map(function (s) {
      return {
        inName: (elementsById[s.element_in] || {}).web_name || '#' + s.element_in,
        outName: (elementsById[s.element_out] || {}).web_name || '#' + s.element_out,
        confirmed: true,
      };
    });
    if (confirmed.length || isDataChecked) return { confirmed: confirmed, estimated: [] };

    var starters = picks.picks.filter(function (p) { return p.position <= 11; });
    var bench = picks.picks.filter(function (p) { return p.position > 11; }).sort(function (a, b) { return a.position - b.position; });
    var startingGk = starters.filter(function (p) { return p.element_type === 1; })[0];

    var out = starters.filter(function (p) {
      var el = elementsById[p.element] || {};
      var fx = fixtureByTeam[el.team];
      var live = liveById[p.element];
      return fx && fx.finished && live && live.minutes === 0;
    });

    var candidatesIn = bench.filter(function (p) {
      var el = elementsById[p.element] || {};
      var fx = fixtureByTeam[el.team];
      var live = liveById[p.element];
      if (!fx || !fx.finished || !live || live.minutes === 0) return false;
      if (p.element_type === 1) return !!startingGk;
      return true;
    });

    var estimated = [];
    var used = {};
    out.forEach(function (o) {
      var pick = candidatesIn.filter(function (c) {
        return !used[c.element] && (o.element_type === 1) === (c.element_type === 1);
      })[0];
      if (!pick) return;
      used[pick.element] = true;
      estimated.push({
        inName: (elementsById[pick.element] || {}).web_name || '#' + pick.element,
        outName: (elementsById[o.element] || {}).web_name || '#' + o.element,
        confirmed: false,
      });
    });
    return { confirmed: confirmed, estimated: estimated };
  }

  function buildPick(pick, ctx) {
    var el = ctx.elementsById[pick.element] || {};
    var team = ctx.teamsById[el.team];
    var fx = ctx.fixtureByTeam[el.team];
    var live = ctx.liveById[pick.element] || {};
    return {
      id: pick.element,
      name: el.web_name || '#' + pick.element,
      position: pick.position,
      elementType: pick.element_type,
      positionShort: POSITION_SHORT_AR[pick.element_type] || '',
      teamShort: team ? team.short_name : '',
      teamName: team ? team.name : '',
      opponent: fx ? fx.opponent : null,
      home: fx ? fx.home : null,
      fixtureFinished: fx ? fx.finished : false,
      points: Number(live.points || 0),
      minutes: Number(live.minutes || 0),
      goals: Number(live.goals || 0),
      assists: Number(live.assists || 0),
      bonus: Number(live.bonus || 0),
      multiplier: pick.multiplier,
      isCaptain: !!pick.is_captain,
      isVice: !!pick.is_vice_captain,
      onBench: pick.position > 11,
      statusLabel: STATUS_AR[el.status || 'a'] || null,
      news: el.news || '',
    };
  }

  function formationOf(starters) {
    var c = { 1: 0, 2: 0, 3: 0, 4: 0 };
    starters.forEach(function (p) { c[p.elementType] = (c[p.elementType] || 0) + 1; });
    return [c[2], c[3], c[4]].join('-');
  }

  function buildTeamView(teamId) {
    var entryRes, bootRes;
    return Promise.all([getJson('/entry/' + teamId + '/'), getBootstrap()]).then(function (r) {
      entryRes = r[0];
      bootRes = r[1];
      var entry = entryRes.data;
      var boot = bootRes.data;
      var elementsById = {};
      boot.elements.forEach(function (e) { elementsById[e.id] = e; });
      var teamsById = {};
      boot.teams.forEach(function (t) { teamsById[t.id] = t; });
      var current = boot.events.filter(function (e) { return e.is_current; })[0] || null;
      var next = boot.events.filter(function (e) { return e.is_next; })[0] || null;

      var candidates = [entry.current_event, current && current.id, current && current.id - 1]
        .filter(function (v, i, a) { return v && v >= 1 && v <= 38 && a.indexOf(v) === i; });

      function tryPicks(i) {
        if (i >= candidates.length) return Promise.resolve(null);
        var g = candidates[i];
        return getJson('/entry/' + teamId + '/event/' + g + '/picks/').then(function (res) {
          return { gw: g, picks: res.data };
        }).catch(function (err) {
          if (err && err.code === 'not_found') return tryPicks(i + 1);
          throw err;
        });
      }

      return tryPicks(0).then(function (found) {
        var gwId = found ? found.gw : null;
        var picks = found ? found.picks : null;
        var eventMeta = boot.events.filter(function (e) { return e.id === gwId; })[0] || null;

        var parallel = gwId
          ? Promise.all([
              getJson('/event/' + gwId + '/live/').catch(function () { return { data: { elements: [] } }; }),
              getJson('/fixtures/?event=' + gwId).catch(function () { return { data: [] }; }),
              getJson('/entry/' + teamId + '/transfers/').catch(function () { return { data: [] }; }),
            ])
          : Promise.resolve([{ data: { elements: [] } }, { data: [] }, { data: [] }]);

        return parallel.then(function (p) {
          var live = p[0].data || { elements: [] };
          var fixtures = p[1].data || [];
          var transfers = p[2].data || [];
          var liveById = {};
          (live.elements || []).forEach(function (e) {
            liveById[e.id] = {
              minutes: e.stats.minutes, points: e.stats.total_points, goals: e.stats.goals_scored,
              assists: e.stats.assists, bonus: e.stats.bonus,
            };
          });
          var fixtureByTeam = buildFixtureMap(fixtures, teamsById);
          var ctx = { elementsById: elementsById, teamsById: teamsById, fixtureByTeam: fixtureByTeam, liveById: liveById };

          var allPicks = picks ? picks.picks.map(function (p) { return buildPick(p, ctx); }) : [];
          var starters = allPicks.filter(function (p) { return !p.onBench; });
          var bench = allPicks.filter(function (p) { return p.onBench; }).sort(function (a, b) { return a.position - b.position; });
          var history = (picks && picks.entry_history) || {};
          var transferCost = Number(history.event_transfers_cost || 0);
          var livePoints = allPicks.reduce(function (s, p) { return s + p.points * p.multiplier; }, 0) - transferCost;
          var benchPoints = bench.reduce(function (s, p) { return s + p.points; }, 0);
          var gwStarted = !!(eventMeta && (eventMeta.finished || eventMeta.data_checked)) || fixtures.some(function (f) { return f.started; });

          return {
            entry: {
              id: entry.id,
              teamName: entry.name,
              managerName: [entry.player_first_name, entry.player_last_name].filter(Boolean).join(' '),
              region: entry.player_region_name || '',
              favouriteTeam: entry.favourite_team && teamsById[entry.favourite_team] ? teamsById[entry.favourite_team].name : null,
            },
            gw: {
              id: gwId,
              name: gwId ? 'الجولة ' + gwId : 'من غير جولة',
              deadline: eventMeta ? eventMeta.deadline_time : null,
              finished: !!(eventMeta && eventMeta.finished),
              dataChecked: !!(eventMeta && eventMeta.data_checked),
              started: gwStarted,
              averagePoints: eventMeta ? eventMeta.average_entry_score : null,
              highestPoints: eventMeta ? eventMeta.highest_score : null,
            },
            live: {
              points: livePoints,
              officialPoints: entry.summary_event_points != null ? entry.summary_event_points : null,
              transferCost: transferCost,
              benchPoints: benchPoints,
              eventTransfers: Number(history.event_transfers || 0),
              overallRank: entry.summary_overall_rank != null ? entry.summary_overall_rank : null,
              eventRank: entry.summary_event_rank != null ? entry.summary_event_rank : null,
              totalPoints: entry.summary_overall_points != null ? entry.summary_overall_points : null,
              bank: entry.last_deadline_bank != null ? entry.last_deadline_bank / 10 : null,
              squadValue: entry.last_deadline_value != null ? entry.last_deadline_value / 10 : null,
              activeChip: picks && picks.active_chip ? CHIP_AR[picks.active_chip] || picks.active_chip : null,
            },
            formation: formationOf(starters),
            starters: starters,
            bench: bench,
            autoSubs: picks ? deriveAutoSubs(picks, elementsById, fixtureByTeam, liveById, !!(eventMeta && eventMeta.data_checked)) : { confirmed: [], estimated: [] },
            transfers: (transfers || []).filter(function (t) { return t.event === gwId; }).map(function (t) {
              return {
                inName: (elementsById[t.element_in] || {}).web_name || '#' + t.element_in,
                outName: (elementsById[t.element_out] || {}).web_name || '#' + t.element_out,
                inCost: t.element_in_cost ? t.element_in_cost / 10 : null,
              };
            }),
            flags: { noPicks: !picks, gwStarted: gwStarted },
            meta: { fetchedAt: new Date().toISOString(), via: { entry: entryRes.via, bootstrap: bootRes.via } },
          };
        });
      });
    });
  }

  var api = {
    fetchTeam: function (teamId) { return buildTeamView(teamId); },
    parseTeamId: parseTeamId,
    clearBootstrap: function () { store(BOOT_KEY, null); },
    POSITION_AR: POSITION_AR,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.FPL = api;
})(typeof window !== 'undefined' ? window : globalThis);
