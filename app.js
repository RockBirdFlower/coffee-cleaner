(function () {
  'use strict';

  // 1. 화면 갱신: 날짜가 바뀌면 전체 새로고침, 같은 날이면 메뉴·날씨·좋아요·방문자 수만 다시 받는다.
  var MENU_RECHECK_ON_RETURN_MS = 60000; // 화면 복귀·포커스 때의 최소 간격
  var MENU_RECHECK_WHILE_OPEN_MS = 15 * 60000; // 계속 켜 둔 화면의 주기

  function refreshOnReturn() {
    refreshScreen(MENU_RECHECK_ON_RETURN_MS);
  }

  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    var wasHiddenFor = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    if (getSeoulDateKey(new Date()) !== pageLoadDateKey) {
      reloadForNewDay();
      return;
    }
    if (wasHiddenFor > 60000) restartTroubleClock();
    // 1분 넘게 다른 화면에 있다 돌아왔으면 같은 날이라도 최신 메뉴·날씨·투표를 바로 확인한다.
    refreshScreen(wasHiddenFor > 60000 ? 0 : MENU_RECHECK_ON_RETURN_MS);
  });
  window.addEventListener('focus', refreshOnReturn);
  // 브라우저가 저장해 둔 옛 화면(bfcache)을 꺼내 보여 줄 때는 새로 열고, 일반 진입이면 최신 정보만 확인한다.
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) reloadForNewDay();
    else refreshOnReturn();
  });
  // 연결이 돌아왔으면 최소 간격을 따지지 않고 바로 다시 받는다.
  window.addEventListener('online', function () {
    // 실패한 요청 없이 끊기기만 했다면, 탭이 숨어 있어 다시 받지 못해도 여기서 문제는 끝난다.
    if (!refreshFailCount) {
      clearTroubleClock();
      updateStaleNotice();
    }
    refreshScreen(0);
  });
  window.addEventListener('offline', function () {
    if (document.visibilityState === 'visible') startTroubleClock();
  });
  setInterval(function () { refreshScreen(MENU_RECHECK_WHILE_OPEN_MS); }, 60000);

  // 기기가 잠들었다 깨어날 때 복귀 신호 없이 타이머만 다시 도는 경우가 있다.
  // 짧은 타이머가 한참 밀렸으면 깨어난 것으로 보고 날짜 변경 여부와 최신 상태를 확인한다.
  var WAKE_CHECK_MS = 3000;
  var lastWakeCheckAt = Date.now();
  setInterval(function () {
    var now = Date.now();
    var asleepFor = now - lastWakeCheckAt;
    lastWakeCheckAt = now;
    if (document.visibilityState !== 'visible') return;
    if (asleepFor > WAKE_CHECK_MS * 5) {
      if (getSeoulDateKey(new Date()) !== pageLoadDateKey) reloadForNewDay();
      else {
        if (asleepFor > 60000) restartTroubleClock();
        refreshScreen(asleepFor > 60000 ? 0 : MENU_RECHECK_ON_RETURN_MS);
      }
    }
  }, WAKE_CHECK_MS);

  // 막 깨어난 기기에서는 요청이 실패하거나 한참 멈춰 있을 수 있다.
  // 오래 걸리면 끊고, 실패한 확인은 "확인했음"으로 남기지 않아 곧 다시 시도하게 한다.
  var FETCH_TIMEOUT_MS = 10000;
  var RETRY_DELAY_MS = 5000;
  var RETRY_DELAY_MAX_MS = 60000;
  var retryDelay = RETRY_DELAY_MS;
  var retryTimer = null;

  function fetchWithTimeout(url, options) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS);
    options = options || {};
    options.signal = controller.signal;
    return fetch(url, options).finally(function () { clearTimeout(timer); });
  }

  // 실패가 이어지면 간격을 두 배씩 늘려 서버에 몰리지 않게 한다.
  function retrySoon() {
    if (retryTimer) return;
    retryTimer = setTimeout(function () {
      retryTimer = null;
      // 자동 재시도만 메뉴의 최소 간격을 건너뛴다. 화면 복귀·포커스는 실패 중에도 간격을 지킨다.
      if (refreshFailCount) lastLunchFetchAt = 0;
      refreshScreen(MENU_RECHECK_ON_RETURN_MS);
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, RETRY_DELAY_MAX_MS);
  }

  // 2. 날짜·문자열 유틸리티
  function getSeoulDateKey(date) {
    var offset = 9 * 60;
    var kstTime = new Date(date.getTime() + offset * 60000);
    return kstTime.toISOString().slice(0, 10);
  }

  var HTML_ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) {
      return HTML_ESCAPE_MAP[ch];
    });
  }

  // 탭끼리 공유되는 저장소가 아니라 이 페이지를 불러온 날짜와 비교해야
  // 다른 탭이 먼저 열려도 오래된 탭이 새로고침된다.
  var pageLoadDateKey = getSeoulDateKey(new Date());

  function refreshScreen(minInterval) {
    // 연결이 끊긴 채 새로고침하면 브라우저 오류 화면으로 바뀌므로 연결이 돌아올 때까지 미룬다.
    if (document.visibilityState !== 'visible') return;
    if (!navigator.onLine) {
      startTroubleClock();
      return;
    }
    if (getSeoulDateKey(new Date()) !== pageLoadDateKey) {
      reloadForNewDay();
      return;
    }
    refreshLunchMenus(minInterval);
    retryBrokenLunchImages();
    loadWeather(minInterval);
    loadLikes(minInterval);
    loadVisits(minInterval);
  }

  // 연결이 안 되는 채로 새로 열면 오류 화면으로 바뀌거나 어제 화면이 그대로 남는다.
  // 작은 파일을 먼저 받아 보고, 받아질 때만 새로 연다.
  async function checkConnection() {
    var response = await fetchWithTimeout('/manifest.webmanifest?check=' + Date.now(), { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
  }

  var reloadingForNewDay = false;

  async function reloadForNewDay() {
    if (reloadingForNewDay) return;
    // 끊긴 동안은 확인 요청을 보내지 않고 실패로도 세지 않는다. 연결이 돌아오면 refreshScreen()이 다시 부른다.
    if (!navigator.onLine) {
      startTroubleClock();
      return;
    }
    reloadingForNewDay = true;
    try {
      await checkConnection();
      window.location.replace(window.location.pathname + '?refresh=' + Date.now());
    } catch (error) {
      reloadingForNewDay = false;
      noteRefreshFailure();
    }
  }

  // 갱신 실패를 알리는 단계
  // 0: 한 번의 실패는 곧 풀리는 경우가 많아 조용히 다시 시도한다.
  // 1: 연달아 실패하면 보이는 식단표가 최신이 아닐 수 있다고 알린다.
  // 2: 실패나 연결 끊김이 1분 넘게 이어지거나 사진을 끝내 못 받으면 인터넷 연결을 확인해 달라고 알린다.
  // 새로고침은 부탁하지 않는다. 자동 재시도가 같은 일을 계속하고 있어, 연결만 돌아오면 저절로 풀린다.
  var FAILS_BEFORE_NOTICE = 2;
  // 화면을 오가거나 새로고침을 누르면 실패 횟수는 빨리 쌓이므로, 1분은 시간으로 잰다.
  var ASK_AFTER_MS = 60000;
  var refreshFailCount = 0;
  var troubleTimer = null; // 첫 실패나 연결 끊김을 알아챈 때부터 잰다.
  var troubleIsLong = false;

  function startTroubleClock() {
    if (troubleTimer) return;
    troubleTimer = setTimeout(function () {
      troubleIsLong = true;
      updateStaleNotice();
    }, ASK_AFTER_MS);
  }

  function clearTroubleClock() {
    clearTimeout(troubleTimer);
    troubleTimer = null;
    troubleIsLong = false;
  }

  // 오래 숨었거나 잠든 동안은 1분에 넣지 않는다. 돌아와 바로 하는 확인의 결과부터 다시 잰다.
  function restartTroubleClock() {
    clearTroubleClock();
    updateStaleNotice();
  }

  // 재시도를 다 쓴 사진은 사진마다 data-gave-up으로 표시한다. 하나의 값으로 공유하면
  // 다른 사진 하나가 열리기만 해도 아직 깨진 사진이 있는데 안내가 내려간다.
  // 크게 보기 화면을 닫아도 그 안의 사진은 DOM에 남으므로, 열려 있을 때만 센다.
  function hasGivenUpImage() {
    if (document.querySelector('#lunchBoard .lunch-modal-image[data-gave-up]')) return true;
    return isLunchModalOpen() && !!document.querySelector('#lunchModalContent .lunch-modal-image[data-gave-up]');
  }

  function updateStaleNotice() {
    // 온라인에서는 한 번의 실패만으로는 이어졌다고 보지 않는다. 끊긴 것을 아는 동안은 요청이 없어 횟수를 보지 않는다.
    var lasting = troubleIsLong && (!navigator.onLine || refreshFailCount >= FAILS_BEFORE_NOTICE);
    var asking = lasting || hasGivenUpImage();
    // 오류 카드가 보이는 중이면 카드가 이미 알려 주므로 첫 단계 안내는 겹쳐 띄우지 않는다.
    var noticing = refreshFailCount >= FAILS_BEFORE_NOTICE && !hasLunchError(lunchItems);
    var text = '최신 메뉴를 확인하지 못했습니다. 다시 시도하는 중입니다.';
    if (asking) text = '인터넷 연결을 확인해 주세요. 연결되면 자동으로 다시 불러옵니다.';
    var notice = document.getElementById('staleNotice');
    notice.textContent = text;
    notice.hidden = !asking && !noticing;
  }

  function noteRefreshFailure() {
    refreshFailCount++;
    startTroubleClock();
    updateStaleNotice();
    retrySoon();
  }

  function noteRefreshSuccess() {
    refreshFailCount = 0;
    retryDelay = RETRY_DELAY_MS;
    clearTroubleClock();
    updateStaleNotice();
  }

  function formatSeoulDate(locale, options) {
    options.timeZone = 'Asia/Seoul';
    return new Intl.DateTimeFormat(locale, options).format(new Date());
  }

  // 요일은 달력처럼 토요일은 파랑, 일요일과 공휴일은 빨강으로 칠한 딱지로 보여 준다.
  var seoulWeekday = formatSeoulDate('en-US', { weekday: 'short' });
  var weekdayChip = document.getElementById('todayWeekday');
  document.getElementById('todayDate').textContent = formatSeoulDate('ko-KR', { month: 'long', day: 'numeric' });
  weekdayChip.textContent = formatSeoulDate('ko-KR', { weekday: 'long' });
  if (seoulWeekday === 'Sat') weekdayChip.classList.add('is-sat');
  if (seoulWeekday === 'Sun') weekdayChip.classList.add('is-red');
  document.getElementById('dayOffNotice').hidden = seoulWeekday !== 'Sat' && seoulWeekday !== 'Sun';

  // 공휴일에도 같은 안내를 띄운다. 날짜가 바뀌면 화면을 새로 열므로 오늘 답은 한 번만 받으면 된다.
  // 요청이 실패했거나 서버가 아직 어제면(기기 시계가 빠른 경우) 답을 받을 때까지 간격을 늘려 다시 묻는다.
  // 자정에는 열린 화면이 함께 새로고침하므로 간격을 무작위로 흩는다.
  var HOLIDAY_RETRY_MAX_MS = 15 * 60000;

  async function loadHoliday(retryDelayMs) {
    var delay = retryDelayMs || RETRY_DELAY_MS;
    function retry() {
      setTimeout(function () {
        loadHoliday(Math.min(delay * 2, HOLIDAY_RETRY_MAX_MS));
      }, delay * (0.5 + Math.random()));
    }
    try {
      var response = await fetchWithTimeout('/api/holiday');
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var payload = await response.json();
      if (!payload.ok || payload.date < pageLoadDateKey) throw new Error('오늘 답이 아님');
      if (payload.date === pageLoadDateKey) {
        showNextHoliday(payload.next);
        // 서버가 내년 목록을 못 받아 다음 공휴일을 모르면 받을 때까지 다시 묻는다. 오늘 안내는 아래에서 바로 띄운다.
        if (payload.nextUnknown) retry();
      }
      // 서버가 더 뒤 날짜면 다시 물어도 이 화면의 날짜 답은 오지 않는다.
      if (!payload.holiday || payload.date !== pageLoadDateKey) return;
      var notice = document.getElementById('dayOffNotice');
      notice.textContent = '오늘은 공휴일(' + payload.holiday + ')이라 이전 메뉴가 표시될 수 있습니다.';
      notice.hidden = false;
      weekdayChip.classList.add('is-red');
    } catch (error) {
      // 부가 안내라서 실패는 알리지 않고 조용히 다시 시도한다.
      retry();
    }
  }

  // 날짜 옆의 '크리스마스 D-8' 표시. 다음 공휴일을 모르면 숨긴 채 둔다.
  function showNextHoliday(next) {
    if (!next || !next.name) return;
    var days = Math.round((Date.parse(next.date + 'T00:00:00Z') - Date.parse(pageLoadDateKey + 'T00:00:00Z')) / 86400000);
    if (!(days > 0)) return;
    var label = document.getElementById('nextHoliday');
    label.textContent = next.name + ' D-' + days;
    label.hidden = false;
  }

  // 3. 점심 메뉴 로직
  var lunchItems = [];
  var lastLunchFetchAt = 0;
  var lunchFetching = false;
  var pendingLunchItems = null;

  function isLunchModalOpen() {
    return document.getElementById('lunchModal').classList.contains('active');
  }

  function hasLunchError(items) {
    return items.some(function (item) { return item.error; });
  }

  function getLunchSignature(items) {
    return items.map(function (item) {
      return item.id + '|' + (item.error ? 'error' : item.imageUrl);
    }).join(',');
  }

  // 메뉴를 마지막으로 받아 온 시각. 예전 식단이 보일 때 이 화면이 언제 확인했는지 알 수 있게 한다.
  function markLunchChecked() {
    var label = document.getElementById('checkedAt');
    label.textContent = formatSeoulDate('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + ' 메뉴 확인';
    document.getElementById('checkedFooter').hidden = false;
  }

  async function manualRefresh() {
    if (!navigator.onLine) {
      startTroubleClock();
      updateStaleNotice();
      return;
    }
    var btn = document.getElementById('manualRefreshBtn');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = '확인 중…';
    try {
      // 날짜가 바뀌었으면 어제 화면에 오늘 메뉴가 섞이지 않게 통째로 새로 연다.
      if (getSeoulDateKey(new Date()) !== pageLoadDateKey) {
        await reloadForNewDay();
        return;
      }
      await Promise.all([
        refreshLunchMenus(0),
        loadWeather(0),
        loadLikes(0),
        loadVisits(0)
      ]);
      retryBrokenLunchImages();
    } finally {
      btn.disabled = false;
      btn.textContent = '새로고침';
    }
  }

  function applyRefreshedLunchItems(items) {
    if (getLunchSignature(items) !== getLunchSignature(lunchItems)) renderLunchBoard(items);
  }

  // 열려 있는 화면의 메뉴만 조용히 다시 받는다. 바뀐 것이 없으면 화면을 건드리지 않는다.
  // 받지 못했거나 오류가 섞여 있으면 확인하지 못한 것으로 남겨, 될 때까지 간격을 늘려 가며 다시 시도한다.
  async function refreshLunchMenus(minInterval) {
    if (lunchFetching || Date.now() - lastLunchFetchAt < minInterval) return;
    lunchFetching = true;
    lastLunchFetchAt = Date.now();
    try {
      var response = await fetchWithTimeout('/api/lunch', { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var items = (await response.json()).items || [];
      if (!items.length) throw new Error('empty menu');
      var failed = hasLunchError(items);
      // 식당별로 반영한다. 오류로 온 식당은 잘 보이던 식단표가 있으면 그대로 두고, 없으면 오류 카드를 보여 준다.
      // 반영을 미뤄 둔 응답이 있으면 그것이 가장 최근에 받은 식단표다.
      var latest = pendingLunchItems || lunchItems;
      var merged = items.map(function (item) {
        if (!item.error) return item;
        return latest.find(function (kept) { return kept.id === item.id && !kept.error; }) || item;
      });
      // 크게 보는 중에는 바꾸지 않고, 닫을 때 반영한다.
      if (isLunchModalOpen()) pendingLunchItems = merged;
      else applyRefreshedLunchItems(merged);
      if (failed) throw new Error('menu error');
      markLunchChecked();
      noteRefreshSuccess();
    } catch (error) {
      noteRefreshFailure();
    } finally {
      lunchFetching = false;
    }
  }

  async function loadLunchMenus() {
    if (lunchFetching) return;
    lunchFetching = true;
    lastLunchFetchAt = Date.now();
    document.getElementById('lunchBoard').innerHTML =
      '<div class="loading"><div class="spinner"></div>메뉴를 불러오는 중</div>';
    try {
      var response = await fetchWithTimeout('/api/lunch', { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var payload = await response.json();
      var items = payload.items || [];
      if (!items.length) throw new Error('empty menu');
      renderLunchBoard(items);
      if (hasLunchError(lunchItems)) {
        noteRefreshFailure();
      } else {
        markLunchChecked();
        noteRefreshSuccess();
      }
    } catch (error) {
      renderLunchBoard([{
        name: '점심 메뉴',
        error: true,
        message: '메뉴를 불러오지 못했습니다.'
      }]);
      // 다시 시도 버튼을 누르지 않아도 될 때까지 알아서 다시 받는다.
      noteRefreshFailure();
    } finally {
      lunchFetching = false;
    }
  }

  function renderLunchImage(item, extraAttrs) {
    var fallbackAttr = item.fallbackImageUrl
      ? ' data-fallback-src="' + escapeHtml(item.fallbackImageUrl) + '"'
      : '';
    return '<img class="lunch-modal-image" src="' + escapeHtml(item.imageUrl) + '" alt="' + escapeHtml(item.name) + ' 식단표"' + fallbackAttr + (extraAttrs || '') + '>';
  }

  function renderLunchError(item) {
    var channelLink = item.channelUrl
      ? '<a class="lunch-channel-link" href="' + escapeHtml(item.channelUrl) + '" target="_blank" rel="noopener">카카오 채널에서 보기</a>'
      : '';
    return '<div class="lunch-sub">' + escapeHtml(item.message) + '</div>' + channelLink +
           '<button type="button" class="btn btn-retry" data-action="retry-lunch">다시 시도</button>';
  }

  var EXTERNAL_LINK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M10 14L19 5M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>';

  // 3-0-0. 메뉴 이미지 신선도: 카카오 채널이 변경 시각을 주지 않으므로 브라우저에 API의 imageUrl을 기록해
  // 이전 날짜와 같은 사진인지, 오늘 새로 바뀐 사진인지 표시한다. 저장소를 못 쓰면 표시 없이 조용히 넘긴다.
  var FRESHNESS_STORAGE_KEY = 'lunch-image-freshness';

  function loadFreshnessMap() {
    try {
      var raw = localStorage.getItem(FRESHNESS_STORAGE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return null;
    }
  }

  function saveFreshnessMap(map) {
    try {
      localStorage.setItem(FRESHNESS_STORAGE_KEY, JSON.stringify(map));
      return true;
    } catch (error) {
      return false;
    }
  }

  function isYesterdayDateKey(prevDateKey, todayKey) {
    return Date.parse(todayKey + 'T00:00:00Z') - Date.parse(prevDateKey + 'T00:00:00Z') === 86400000;
  }

  function formatMonthDay(dateKey) {
    var parts = dateKey.split('-');
    return parts.length === 3 ? Number(parts[1]) + '월 ' + Number(parts[2]) + '일' : '';
  }

  // 그날 바뀐 것을 확인한 사진만 "M월 D일부터"로 쓴다. 그 밖의 날짜는 이 기기가 처음 본 날이라
  // 사진은 그 전에 올라왔을 수 있으므로 "이전부터"로 쓴다.
  function formatStaleFreshness(prevDateKey, todayKey, changedThatDay) {
    if (isYesterdayDateKey(prevDateKey, todayKey)) return '어제와 같은 사진';
    var md = formatMonthDay(prevDateKey);
    return md ? md + (changedThatDay ? '부터' : ' 이전부터') + ' 같은 사진' : '이전과 같은 사진';
  }

  function formatChangedSince(prevSeenDate, todayKey) {
    if (isYesterdayDateKey(prevSeenDate, todayKey)) return '새 사진 (어제 이후 바뀜)';
    var md = formatMonthDay(prevSeenDate);
    return md ? '새 사진 (' + md + ' 이후 바뀜)' : '새 사진';
  }

  function resolveLunchFreshness(items) {
    var map = loadFreshnessMap();
    if (!map) return {};
    var today = getSeoulDateKey(new Date());
    var nowTime = formatSeoulDate('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    var updated = false;
    var badges = {};

    items.forEach(function (item) {
      if (item.error || !item.id || !item.imageUrl) return;
      var prev = map[item.id];
      var prevLastSeen = prev && typeof prev.lastSeenDate === 'string'
        ? prev.lastSeenDate
        : (prev && typeof prev.firstSeenDate === 'string' ? prev.firstSeenDate : '');

      if (
        !prev ||
        typeof prev.imageUrl !== 'string' ||
        typeof prev.firstSeenDate !== 'string' ||
        prev.firstSeenDate > today ||
        prevLastSeen > today
      ) {
        // 최초 확인이거나 기기 시계가 뒤로 갔으면 기준만 저장하고 오탐 없이 숨긴다.
        map[item.id] = {
          imageUrl: item.imageUrl,
          firstSeenDate: today,
          lastSeenDate: today,
          firstSeenTime: nowTime,
          changeKind: 'none'
        };
        updated = true;
        return;
      }

      if (prev.imageUrl !== item.imageUrl) {
        // 오늘 이미 옛 사진을 본 상태에서만 "오늘 변경"으로 확정한다.
        var confirmedToday = prevLastSeen === today;
        map[item.id] = {
          imageUrl: item.imageUrl,
          firstSeenDate: today,
          lastSeenDate: today,
          firstSeenTime: nowTime,
          changeKind: confirmedToday ? 'today' : 'since',
          prevSeenDate: prevLastSeen
        };
        updated = true;
        badges[item.id] = confirmedToday
          ? { tone: 'is-fresh', text: '오늘 변경 (' + nowTime + ')' }
          : { tone: '', text: formatChangedSince(prevLastSeen, today) };
        return;
      }

      if (prev.lastSeenDate !== today) {
        prev.lastSeenDate = today;
        updated = true;
      }

      if (prev.firstSeenDate < today) {
        badges[item.id] = { tone: 'is-stale', text: formatStaleFreshness(prev.firstSeenDate, today, prev.changeKind === 'today') };
      } else if (prev.changeKind === 'today' && prev.firstSeenTime) {
        badges[item.id] = { tone: 'is-fresh', text: '오늘 변경 (' + prev.firstSeenTime + ')' };
      } else if (prev.changeKind === 'since' && prev.prevSeenDate) {
        badges[item.id] = { tone: '', text: formatChangedSince(prev.prevSeenDate, today) };
      }
    });

    if (updated && !saveFreshnessMap(map)) return {};
    return badges;
  }

  function renderLunchBoard(items) {
    lunchItems = items;
    var lunchBoard = document.getElementById('lunchBoard');
    if (!lunchItems.length) {
      lunchBoard.innerHTML = '<div class="lunch-modal-item" style="text-align:center;padding:20px;"><div class="lunch-sub">표시할 메뉴가 없습니다.</div></div>';
      return;
    }
    var freshnessMap = resolveLunchFreshness(lunchItems);
    var viewableIndex = 0;
    lunchBoard.innerHTML = lunchItems.map(function (item) {
      // 좋아요 버튼이 카드 안에 있으므로 크게 보기는 카드 전체가 아니라 이미지에만 건다.
      var content = item.error
        ? renderLunchError(item)
        : renderLunchImage(item, ' role="button" tabindex="0" data-modal-index="' + (viewableIndex++) + '"');
      var channelHref = !item.error && (item.linkUrl || item.channelUrl);
      var channelBtn = channelHref
        ? '<a class="lunch-head-link" href="' + escapeHtml(channelHref) + '" target="_blank" rel="noopener" aria-label="' + escapeHtml(item.name) + ' 카카오 채널 열기" title="카카오 채널 열기">' + EXTERNAL_LINK_ICON + '</a>'
        : '';
      var likeSlot = item.error ? '' : '<span class="like-slot" data-like-id="' + escapeHtml(item.id) + '"></span>';
      var freshness = !item.error && freshnessMap[item.id];
      var freshnessClass = freshness ? 'lunch-freshness' + (freshness.tone ? ' ' + freshness.tone : '') : '';
      var freshnessLine = freshness
        ? '<div class="' + freshnessClass + '">' + escapeHtml(freshness.text) + '</div>'
        : '';

      return '<div class="lunch-modal-item' + (item.error ? ' is-error' : '') + '">' +
             '<div class="lunch-head"><div class="lunch-name">' + escapeHtml(item.name) + channelBtn + '</div>' + likeSlot + '</div>' +
             content + freshnessLine + '</div>';
    }).join('');
    renderLikes();
    // 깨졌던 사진이 새 식단표로 바뀌었으면 그 사진의 안내도 함께 거둔다.
    updateStaleNotice();
  }

  // 3-0. 사진 내려받기 실패: 고해상도(img_xl)가 실패하면 원본(img_m)으로 먼저 폴백하고, 그 뒤 지수 백오프로 재시도한다.
  var IMAGE_RETRY_MAX = 5;
  var IMAGE_RETRY_DELAY_MS = 3000;

  function reloadLunchImage(img) {
    // 같은 주소라도 다시 넣으면 브라우저가 새로 내려받는다.
    img.src = img.getAttribute('src');
  }

  // error는 위로 전달되지 않는 이벤트라 캡처 단계에서 한 번에 받는다. 3초부터 두 배씩 늘려 다섯 번까지 시도한다.
  document.addEventListener('error', function (event) {
    var img = event.target;
    if (!img.matches || !img.matches('.lunch-modal-image')) return;

    var fallbackSrc = img.getAttribute('data-fallback-src');
    if (fallbackSrc && !img.getAttribute('data-fallback-used')) {
      img.setAttribute('data-fallback-used', '1');
      img.removeAttribute('data-retry');
      img.src = fallbackSrc;
      return;
    }

    var tries = Number(img.getAttribute('data-retry') || 0);
    if (tries >= IMAGE_RETRY_MAX) {
      img.setAttribute('data-gave-up', '1');
      updateStaleNotice();
      return;
    }
    img.setAttribute('data-retry', tries + 1);
    setTimeout(function () {
      if (img.isConnected) reloadLunchImage(img);
    }, IMAGE_RETRY_DELAY_MS * Math.pow(2, tries));
  }, true);

  document.addEventListener('load', function (event) {
    var img = event.target;
    if (!img.matches || !img.matches('.lunch-modal-image') || !img.hasAttribute('data-gave-up')) return;
    img.removeAttribute('data-gave-up');
    updateStaleNotice();
  }, true);

  // 다섯 번을 다 쓰고도 깨진 채 남은 사진은 화면에 돌아오거나 주기적으로 확인할 때 처음부터 다시 시도한다.
  function retryBrokenLunchImages() {
    document.querySelectorAll('.lunch-modal-image').forEach(function (img) {
      if (!img.complete || img.naturalWidth > 0 || Number(img.getAttribute('data-retry') || 0) < IMAGE_RETRY_MAX) return;
      img.removeAttribute('data-retry');
      reloadLunchImage(img);
    });
  }

  // 3-1. 좋아요: 하루에 한 식당만, 한 번 누를 수 있다. 저장소가 숫자를 내릴 수 없어 취소는 없다.
  var LIKE_STORAGE_KEY = 'lunch-like';
  var HEART_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
  var likeCounts = null; // 한 번도 받지 못했으면 좋아요 영역을 그리지 않는다.
  var likeDate = '';
  var likeSending = false;
  var likesFetching = false;
  var lastLikesFetchAt = 0;
  var myLikeFallback = null; // 저장소를 못 쓰는 브라우저에서도 화면을 연 동안은 한 번으로 막는다.

  function getMyLike() {
    var saved = myLikeFallback;
    try {
      saved = JSON.parse(localStorage.getItem(LIKE_STORAGE_KEY)) || saved;
    } catch (error) {
      // 저장소를 못 쓰면 이번 화면의 기록만 본다.
    }
    return saved && saved.date === likeDate ? saved.id : null;
  }

  function saveMyLike(id) {
    myLikeFallback = { date: likeDate, id: id };
    try {
      localStorage.setItem(LIKE_STORAGE_KEY, JSON.stringify(myLikeFallback));
    } catch (error) {
      // 저장하지 못해도 이번 화면에서는 myLikeFallback으로 막힌다.
    }
  }

  function applyLikes(payload) {
    // 자정 전의 어제 응답이 늦게 올 수 있다. 지난 날짜는 버린다.
    if (payload.date < likeDate) return;
    // 같은 날에는 숫자가 줄지 않으므로, 늦게 도착한 예전 응답이 방금 누른 좋아요를 지우지 않게 큰 값을 남긴다.
    var sameDay = likeCounts && payload.date === likeDate;
    // 응답에 빠진 식당(서버가 못 읽은 숫자)은 보이던 값을 그대로 둔다.
    var counts = sameDay ? Object.assign({}, likeCounts) : {};
    Object.keys(payload.counts).forEach(function (id) {
      counts[id] = sameDay ? Math.max(payload.counts[id], likeCounts[id] || 0) : payload.counts[id];
    });
    likeCounts = counts;
    likeDate = payload.date;
    renderLikes();
  }

  function renderLikes() {
    var myLike = getMyLike();
    var best = 0;
    var leaders = [];
    Object.keys(likeCounts || {}).forEach(function (id) {
      if (likeCounts[id] > best) {
        best = likeCounts[id];
        leaders = [id];
      } else if (likeCounts[id] === best) {
        leaders.push(id);
      }
    });

    document.querySelectorAll('.like-slot').forEach(function (slot) {
      var id = slot.getAttribute('data-like-id');
      if (!likeCounts || likeCounts[id] == null) {
        slot.innerHTML = '';
        return;
      }
      var liked = myLike === id;
      var badge = best > 0 && leaders.length === 1 && leaders[0] === id ? '<span class="like-badge">인기</span>' : '';
      slot.innerHTML = badge +
        '<button type="button" class="like-btn' + (liked ? ' is-liked' : '') + '"' +
        ' data-like-target="' + escapeHtml(id) + '"' +
        ' aria-pressed="' + liked + '" aria-label="좋아요 ' + likeCounts[id] + '개"' +
        (myLike || likeSending ? ' disabled' : '') +
        '>' + HEART_ICON + '<span>' + likeCounts[id] + '</span></button>';
    });
  }

  async function loadLikes(minInterval) {
    if (likesFetching || Date.now() - lastLikesFetchAt < (minInterval || 0)) return;
    likesFetching = true;
    lastLikesFetchAt = Date.now();
    try {
      var response = await fetchWithTimeout('/api/likes');
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var payload = await response.json();
      if (payload.ok) applyLikes(payload);
    } catch (error) {
      // 보이던 숫자 유지, 처음부터 실패했으면 숨긴 채 둔다. 다음 확인 때 다시 받는다.
      lastLikesFetchAt = 0;
    } finally {
      likesFetching = false;
    }
  }

  async function sendLike(id) {
    if (likeSending || getMyLike()) return;
    likeSending = true;
    renderLikes();
    try {
      var response = await fetchWithTimeout('/api/likes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id })
      });
      var payload = response.ok ? await response.json() : null;
      if (payload && payload.ok) {
        // applyLikes가 날짜 변경 여부를 먼저 판정한 뒤 likeDate를 갱신하므로, saveMyLike보다 먼저 호출한다.
        applyLikes(payload);
        // 그사이 새 날짜로 넘어가 버려진 어제 응답이면, 오늘 누른 것으로 남기지 않는다.
        if (payload.date === likeDate) saveMyLike(id);
      }
    } catch (error) {
      // 실패하면 다시 누를 수 있게 버튼만 되돌린다.
    }
    likeSending = false;
    renderLikes();
  }

  var lunchModalHistoryPushed = false;
  var lunchModalOpener = null;

  function selectLunchModalItem(index) {
    document.querySelectorAll('#lunchModalContent .lunch-modal-item').forEach(function (el, itemIndex) {
      el.classList.toggle('is-selected', itemIndex === index);
    });
    document.querySelectorAll('#lunchModalTabs .lunch-modal-tab').forEach(function (btn, itemIndex) {
      var selected = itemIndex === index;
      btn.classList.toggle('is-active', selected);
      btn.setAttribute('aria-pressed', String(selected));
    });
    document.getElementById('lunchModal').scrollTop = 0;
  }

  function showLunchModal(index) {
    lunchModalOpener = document.activeElement;
    var content = document.getElementById('lunchModalContent');
    var tabs = document.getElementById('lunchModalTabs');
    var modal = document.getElementById('lunchModal');
    var viewable = lunchItems.filter(function (item) { return !item.error; });
    content.innerHTML = viewable.map(function (item, itemIndex) {
      return '<div class="lunch-modal-item' + (itemIndex === index ? ' is-selected' : '') + '">' +
             '<div class="lunch-name">' + escapeHtml(item.name) + '</div>' +
             renderLunchImage(item) +
             '</div>';
    }).join('');
    updateStaleNotice();
    if (viewable.length > 1) {
      tabs.innerHTML = viewable.map(function (item, itemIndex) {
        var active = itemIndex === index;
        return '<button type="button" class="lunch-modal-tab' + (active ? ' is-active' : '') + '"' +
               ' data-tab-index="' + itemIndex + '" aria-pressed="' + active + '">' +
               escapeHtml(item.name) + '</button>';
      }).join('');
      tabs.hidden = false;
      modal.classList.add('has-tabs');
    } else {
      tabs.innerHTML = '';
      tabs.hidden = true;
      modal.classList.remove('has-tabs');
    }
    modal.classList.add('active');
    document.body.classList.add('modal-open');
    modal.scrollTop = 0;

    // 뒤로가기가 페이지 이탈 대신 모달 닫기로 동작하도록 기록을 하나 쌓는다.
    if (!lunchModalHistoryPushed) {
      history.pushState({ lunchModal: true }, '');
      lunchModalHistoryPushed = true;
    }
    modal.querySelector('.modal-close').focus();
  }

  function hideLunchModal() {
    var modal = document.getElementById('lunchModal');
    var wasOpen = modal.classList.contains('active');
    lunchModalHistoryPushed = false;
    modal.classList.remove('active');
    document.body.classList.remove('modal-open');
    // 닫힌 모달의 사진이 DOM에 남으면 재시도 타이머와 retryBrokenLunchImages()가 계속 다시 받는다.
    // 열 때 showLunchModal()이 통째로 새로 그리므로 비워도 잃는 것이 없다. updateStaleNotice()보다 앞에서 비운다.
    document.getElementById('lunchModalContent').innerHTML = '';
    // 키보드 사용자가 모달을 연 카드로 돌아오게 한다.
    if (wasOpen && lunchModalOpener && lunchModalOpener.focus) lunchModalOpener.focus();
    if (pendingLunchItems) {
      var refreshedItems = pendingLunchItems;
      pendingLunchItems = null;
      applyRefreshedLunchItems(refreshedItems);
    }
    // 크게 보기 화면의 사진 때문에 떠 있던 안내를 닫을 때 다시 판단한다.
    updateStaleNotice();
  }

  function closeLunchModal() {
    if (lunchModalHistoryPushed) {
      // popstate에서 실제로 닫는다. 연속 탭으로 페이지를 벗어나지 않도록 먼저 해제한다.
      lunchModalHistoryPushed = false;
      history.back();
      return;
    }
    hideLunchModal();
  }

  window.addEventListener('popstate', hideLunchModal);

  document.addEventListener('keydown', function (event) {
    var modal = document.querySelector('#lunchModal.active, #gameModal.active');
    if (event.key === 'Escape' && modal) {
      if (modal.id === 'gameModal') closeGameModal();
      else closeLunchModal();
    } else if (event.key === 'Tab' && modal) {
      // 열린 창 안의 포커스 가능한 요소 안에서 순환시킨다.
      var focusables = Array.from(modal.querySelectorAll('button, input')).filter(function (el) {
        return !el.disabled && el.offsetParent !== null;
      });
      if (!focusables.length) return;
      var currentIndex = focusables.indexOf(document.activeElement);
      var nextIndex = event.shiftKey
        ? (currentIndex <= 0 ? focusables.length - 1 : currentIndex - 1)
        : (currentIndex + 1) % focusables.length;
      event.preventDefault();
      focusables[nextIndex].focus();
    } else if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[role="button"]')) {
      event.preventDefault();
      event.target.click();
    }
  });

  // 4. 놀이 창: 아래 버튼 줄에서 고른 놀이 하나만 띄운다.
  // 닫을 때 숨기기만 하므로, 다시 열면 하던 판이 그대로 남아 있다.
  var gameModalHistoryPushed = false;
  var gameModalOpener = null;

  function showGameModal(opener) {
    var modal = document.getElementById('gameModal');
    var name = opener.getAttribute('data-game');
    gameModalOpener = opener;
    modal.querySelectorAll('[data-game-panel]').forEach(function (panel) {
      var selected = panel.getAttribute('data-game-panel') === name;
      panel.hidden = !selected;
      if (selected) modal.setAttribute('aria-labelledby', panel.getAttribute('aria-labelledby'));
    });
    modal.classList.add('active');
    document.body.classList.add('modal-open');
    modal.querySelector('.game-body').scrollTop = 0;

    // 식단표 크게 보기와 같이, 뒤로가기가 창 닫기로 동작하도록 기록을 하나 쌓는다.
    if (!gameModalHistoryPushed) {
      history.pushState({ gameModal: true }, '');
      gameModalHistoryPushed = true;
    }
    modal.querySelector('.game-close').focus();
  }

  function hideGameModal() {
    var modal = document.getElementById('gameModal');
    gameModalHistoryPushed = false;
    if (!modal.classList.contains('active')) return;
    modal.classList.remove('active');
    document.body.classList.remove('modal-open');
    if (gameModalOpener) gameModalOpener.focus();
  }

  function closeGameModal() {
    if (gameModalHistoryPushed) {
      // popstate에서 실제로 닫는다. 연속 탭으로 페이지를 벗어나지 않도록 먼저 해제한다.
      gameModalHistoryPushed = false;
      history.back();
      return;
    }
    hideGameModal();
  }

  window.addEventListener('popstate', hideGameModal);

  // 4-1. 로또
  var lastLottoText = '';

  function generateLotto() {
    var nums = [];
    while (nums.length < 6) {
      var n = Math.floor(Math.random() * 45) + 1;
      if (nums.indexOf(n) === -1) nums.push(n);
    }
    nums.sort(function (a, b) { return a - b; });
    var bonus;
    do { bonus = Math.floor(Math.random() * 45) + 1; } while (nums.indexOf(bonus) !== -1);

    function ballColor(n) {
      if (n <= 10) return 'ball-yellow';
      if (n <= 20) return 'ball-blue';
      if (n <= 30) return 'ball-red';
      if (n <= 40) return 'ball-gray';
      return 'ball-green';
    }

    lastLottoText = nums.join(', ') + ' + ' + bonus;
    document.getElementById('lottoNumbers').innerHTML = nums.map(function (n) {
      return '<span class="lotto-ball ' + ballColor(n) + '">' + n + '</span>';
    }).join('');
    document.getElementById('lottoBonus').className = 'lotto-bonus-ball ' + ballColor(bonus);
    document.getElementById('lottoBonus').textContent = bonus;
    var copyBtn = document.getElementById('lottoCopyBtn');
    copyBtn.textContent = '번호 복사';
    copyBtn.hidden = false;
    document.getElementById('lottoRerollBtn').textContent = '다시 뽑기';
  }

  async function copyLotto() {
    if (!lastLottoText) return;
    var btn = document.getElementById('lottoCopyBtn');
    try {
      await navigator.clipboard.writeText(lastLottoText);
      btn.textContent = '복사됨!';
      setTimeout(function () { btn.textContent = '번호 복사'; }, 1500);
    } catch (error) {
      btn.textContent = '복사 실패';
      setTimeout(function () { btn.textContent = '번호 복사'; }, 1500);
    }
  }

  // 5. 커피 내기: 인원수만큼 카드를 깔고 한 장에만 당첨을 숨긴다. 이름 입력 없이 한 명씩 고른다.
  var COFFEE_MIN = 2;
  var COFFEE_MAX = 12;
  var coffeeCount = 4;
  var coffeeLoser = -1;
  var coffeeDone = false;
  var coffeeStarted = false; // 한 장이라도 뒤집었으면 판이 끝날 때까지 인원을 바꾸지 못하게 한다.
  var lastCoffeeText = '';

  function updateCoffeeStepper() {
    var locked = coffeeStarted && !coffeeDone;
    var hint = locked ? '진행 중에는 인원을 바꿀 수 없어요. 다시 섞기로 새 판을 시작하세요.' : '';
    document.getElementById('coffeeCount').textContent = coffeeCount + '명';
    ['coffeeDec', 'coffeeInc'].forEach(function (id) {
      var btn = document.getElementById(id);
      btn.disabled = locked || (id === 'coffeeDec' ? coffeeCount <= COFFEE_MIN : coffeeCount >= COFFEE_MAX);
      btn.title = hint;
    });
  }

  function startCoffee() {
    coffeeLoser = Math.floor(Math.random() * coffeeCount);
    coffeeDone = false;
    coffeeStarted = false;
    lastCoffeeText = '';
    var copyBtn = document.getElementById('coffeeCopyBtn');
    copyBtn.hidden = true;
    copyBtn.textContent = '결과 복사';
    updateCoffeeStepper();
    var cards = '';
    for (var i = 0; i < coffeeCount; i++) {
      cards += '<button type="button" class="coffee-card" data-card-index="' + i + '" aria-label="카드 ' + (i + 1) + '">?</button>';
    }
    var grid = document.getElementById('coffeeCards');
    grid.innerHTML = cards;
    // 5명까지는 한 줄. 6명부터 PC는 두 줄, 휴대폰은 한 줄에 4장.
    grid.style.setProperty('--cols', coffeeCount <= 5 ? coffeeCount : Math.ceil(coffeeCount / 2));
    grid.style.setProperty('--cols-mobile', coffeeCount <= 5 ? coffeeCount : 4);
    document.getElementById('coffeeStatus').textContent = '한 명씩 카드를 고르세요';
  }

  function changeCoffeeCount(delta) {
    // 버튼이 잠겨 있어도, 다른 경로로 불려 진행 중인 판이 초기화되지 않게 한 번 더 막는다.
    if (coffeeStarted && !coffeeDone) return;
    var next = Math.min(COFFEE_MAX, Math.max(COFFEE_MIN, coffeeCount + delta));
    if (next === coffeeCount) return;
    coffeeCount = next;
    startCoffee();
  }

  function flipCoffeeCard(index) {
    if (coffeeDone) return;
    var cards = document.querySelectorAll('.coffee-card');
    if (!coffeeStarted) {
      coffeeStarted = true;
      updateCoffeeStepper();
    }
    if (index !== coffeeLoser) {
      cards[index].textContent = '통과';
      cards[index].classList.add('is-safe', 'is-flipped');
      cards[index].disabled = true;
      // 한 장만 남으면 그 카드가 당첨이므로 바로 공개한다.
      if (document.querySelectorAll('.coffee-card:not(:disabled)').length > 1) return;
    }
    coffeeDone = true;
    cards.forEach(function (card) { card.disabled = true; });
    cards[coffeeLoser].textContent = '☕';
    cards[coffeeLoser].classList.add('is-loser', 'is-flipped');
    cards[coffeeLoser].setAttribute('aria-label', '카드 ' + (coffeeLoser + 1) + ' 당첨');
    document.getElementById('coffeeStatus').textContent = '당첨! 오늘 커피 삽니다';
    lastCoffeeText = '커피 내기 ' + coffeeCount + '명 · ' + (coffeeLoser + 1) + '번 카드 당첨 ☕';
    document.getElementById('coffeeCopyBtn').hidden = false;
    updateCoffeeStepper();
  }

  async function copyCoffeeResult() {
    if (!lastCoffeeText) return;
    var btn = document.getElementById('coffeeCopyBtn');
    try {
      await navigator.clipboard.writeText(lastCoffeeText);
      btn.textContent = '복사됨!';
    } catch (error) {
      btn.textContent = '복사 실패';
    }
    setTimeout(function () { btn.textContent = '결과 복사'; }, 1500);
  }

  // 6. 날씨: 부가 정보라서 실패하면 줄을 숨긴 채 둔다.
  // 비·눈 표시가 아래에 붙는 아이콘은 구름을 위로 올려 그린다.
  var CLOUD_HIGH = '<path d="M7 15a4 4 0 0 1-.5-7.97A6 6 0 0 1 18 8a3.5 3.5 0 0 1-.5 7H7z"/>';
  var WEATHER_ICONS = {
    sun: '<g class="wx-sun"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/></g>',
    'cloud-sun': '<g class="wx-sun"><circle cx="16.5" cy="7.5" r="3.2"/><path d="M16.5 1.8v1.4M22.2 7.5h-1.4M20.5 3.5l-1 1"/></g>' +
      '<path class="wx-cover" d="M6.5 19a3.5 3.5 0 0 1-.4-6.98A5.2 5.2 0 0 1 16 12.8a3 3 0 0 1-.4 6.2H6.5z"/>',
    cloud: '<path d="M7 18a4 4 0 0 1-.5-7.97A6 6 0 0 1 18 11a3.5 3.5 0 0 1-.5 7H7z"/>',
    fog: CLOUD_HIGH + '<path d="M5 18.5h14M8 21.5h8"/>',
    rain: CLOUD_HIGH + '<path class="wx-rain" d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>',
    snow: CLOUD_HIGH + '<g class="wx-snow"><circle cx="8" cy="19.5" r="1"/><circle cx="12" cy="19.5" r="1"/><circle cx="16" cy="19.5" r="1"/></g>',
    storm: CLOUD_HIGH + '<path class="wx-sun" d="M13 16.5l-2.5 3.5h3L12 23"/>',
    drop: '<path class="wx-rain" d="M12 4c3 3.6 5 6.3 5 9a5 5 0 0 1-10 0c0-2.7 2-5.4 5-9z"/>'
  };
  var DUST_TONES = { '좋음': 'is-good', '보통': 'is-fair', '나쁨': 'is-bad', '매우 나쁨': 'is-worst' };

  function weatherIcon(name) {
    if (!WEATHER_ICONS[name]) return '';
    return '<svg class="weather-icon" viewBox="0 0 24 24" aria-hidden="true">' + WEATHER_ICONS[name] + '</svg>';
  }

  // extra: 넓은 화면에서만 기본으로 보여 주는 칸 (모바일·태블릿에서는 탭해서 펼침)
  function weatherCell(label, iconHtml, value, text, extra, valueClass) {
    return '<div class="weather-cell' + (extra ? ' is-extra' : '') + '">' +
      '<span class="weather-label">' + escapeHtml(label) + '</span>' +
      '<span class="weather-value' + (valueClass ? ' ' + valueClass : '') + '">' + iconHtml + '<b>' + escapeHtml(value) + '</b>' +
      (text ? '<span class="weather-text">' + escapeHtml(text) + '</span>' : '') +
      '</span></div>';
  }

  function toggleWeatherExtra() {
    var line = document.getElementById('weatherLine');
    if (!line.classList.contains('has-extra') || window.innerWidth >= 1024) return;
    var expanded = line.classList.toggle('is-expanded');
    line.setAttribute('aria-expanded', String(expanded));
  }

  var lastWeatherFetchAt = 0;
  var weatherFetching = false;
  var lastWeatherHtml = '';

  // 처음에는 간격 없이, 그 뒤로는 메뉴와 같은 간격으로 다시 받는다. 실패하면 보이던 값을 그대로 둔다.
  async function loadWeather(minInterval) {
    if (weatherFetching || Date.now() - lastWeatherFetchAt < (minInterval || 0)) return;
    weatherFetching = true;
    lastWeatherFetchAt = Date.now();
    try {
      var response = await fetchWithTimeout('/api/weather');
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var weather = await response.json();
      if (!weather.ok) return;

      var cells = [weatherCell(weather.location + ' 지금', weatherIcon(weather.now.icon), weather.now.temperature + '°', weather.now.text)];
      if (weather.lunch) {
        cells.push(weatherCell('12시', weatherIcon(weather.lunch.icon), weather.lunch.temperature + '°', weather.lunch.text));
      }
      var hasExtra = false;
      if (weather.evening) {
        hasExtra = true;
        cells.push(weatherCell('18시', weatherIcon(weather.evening.icon), weather.evening.temperature + '°', weather.evening.text, true));
      }
      if (weather.range) {
        hasExtra = true;
        cells.push(weatherCell('최고 / 최저', '', weather.range.high + '° / ' + weather.range.low + '°', '', true));
      }
      if (weather.rain.chance != null) {
        var rainClass = weather.rain.chance >= 40 ? 'is-rain-high' : '';
        cells.push(weatherCell(weather.rain.label + ' 강수', weatherIcon('drop'), weather.rain.chance + '%', '', false, rainClass));
      }
      if (weather.dust) {
        cells.push(weatherCell('미세먼지', '<span class="weather-dot ' + (DUST_TONES[weather.dust] || '') + '"></span>', weather.dust, ''));
      }

      var html = cells.join('');
      if (html === lastWeatherHtml) return;
      lastWeatherHtml = html;
      var line = document.getElementById('weatherLine');
      line.innerHTML = html;
      line.classList.toggle('has-extra', hasExtra);
      if (hasExtra) {
        line.setAttribute('role', 'button');
        line.setAttribute('tabindex', '0');
        line.setAttribute('aria-expanded', String(line.classList.contains('is-expanded')));
        line.setAttribute('title', '탭하여 추가 날씨 보기');
      }
      line.hidden = false;
    } catch (error) {
      // 보이던 값(없었으면 숨긴 상태)을 유지하고, 다음 확인 때 다시 받는다.
      lastWeatherFetchAt = 0;
    } finally {
      weatherFetching = false;
    }
  }

  // 7. 오늘 방문자 수: 브라우저마다 하루 한 번만 세고, 그 뒤로는 읽기만 한다.
  var VISIT_STORAGE_KEY = 'lunch-visit';
  var VISIT_ICON = '<svg class="meta-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-3.6 3-5.8 7-5.8s7 2.2 7 5.8"/></svg>';
  var visitCount = 0;
  var visitDate = '';
  var lastVisitsFetchAt = 0;
  var visitsFetching = false;

  // 기록을 남길 수 없는 브라우저는 열 때마다 세어져 숫자가 부풀므로 세지 않는다.
  function shouldCountVisit() {
    try {
      if (localStorage.getItem(VISIT_STORAGE_KEY) === pageLoadDateKey) return false;
      localStorage.setItem(VISIT_STORAGE_KEY, localStorage.getItem(VISIT_STORAGE_KEY) || '');
      return true;
    } catch (error) {
      return false;
    }
  }

  async function loadVisits(minInterval) {
    if (visitsFetching || Date.now() - lastVisitsFetchAt < (minInterval || 0)) return;
    visitsFetching = true;
    lastVisitsFetchAt = Date.now();
    try {
      var counting = shouldCountVisit();
      var response = await fetchWithTimeout('/api/visits', counting ? { method: 'POST' } : undefined);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var payload = await response.json();
      if (!payload.ok) return;
      // 비교할 때와 같은 기기 날짜로 남겨야 기기 시계가 틀려도 다시 세지 않는다.
      if (counting) localStorage.setItem(VISIT_STORAGE_KEY, pageLoadDateKey);

      // 자정 전에 저장된 어제 응답이 늦게 올 수 있다. 지난 날짜는 버리고, 새 날짜면 다시 잡는다.
      if (payload.date < visitDate) return;
      if (payload.date !== visitDate) visitCount = 0;
      visitDate = payload.date;
      // 같은 날에는 줄지 않으므로 잠깐 저장된 예전 응답이 와도 큰 값을 남긴다.
      visitCount = Math.max(visitCount, payload.count);
      var label = document.getElementById('visitCount');
      if (!visitCount) {
        label.hidden = true;
        return;
      }
      label.innerHTML = VISIT_ICON + '<span>오늘 <b>' + visitCount + '</b>명 방문</span>';
      label.hidden = false;
    } catch (error) {
      // 보이던 숫자 유지, 처음부터 실패했으면 숨긴 채 둔다. 다음 확인 때 다시 받는다.
      lastVisitsFetchAt = 0;
    } finally {
      visitsFetching = false;
    }
  }

  // 8. 숫자야구: 서로 다른 숫자 3개를 정해진 횟수 안에 맞힌다. 정답은 첫 공을 던질 때 정한다.
  var BASEBALL_MAX_TRIES = 9;
  var baseballSecret = '';
  var baseballGuesses = [];
  var baseballDone = false;

  function makeBaseballSecret() {
    var digits = '0123456789'.split('');
    var secret = '';
    while (secret.length < 3) secret += digits.splice(Math.floor(Math.random() * digits.length), 1)[0];
    return secret;
  }

  function judgeBaseball(secret, guess) {
    var strikes = 0;
    var balls = 0;
    for (var i = 0; i < 3; i++) {
      if (guess[i] === secret[i]) strikes++;
      else if (secret.indexOf(guess[i]) !== -1) balls++;
    }
    return { strikes: strikes, balls: balls };
  }

  function formatBaseballResult(result) {
    var parts = [];
    if (result.strikes) parts.push(result.strikes + '스트라이크');
    if (result.balls) parts.push(result.balls + '볼');
    return parts.length ? parts.join(' ') : '아웃';
  }

  // 기록 9칸은 던지기 전부터 그려 두어, 던질 때마다 화면이 밀리지 않게 한다.
  function renderBaseballHistory() {
    var html = '';
    for (var i = 0; i < BASEBALL_MAX_TRIES; i++) {
      var guess = baseballGuesses[i];
      if (!guess) {
        html += '<li><span aria-hidden="true">' + (i + 1) + '</span></li>';
        continue;
      }
      var result = judgeBaseball(baseballSecret, guess);
      var parts = [];
      if (result.strikes) parts.push(result.strikes + 'S');
      if (result.balls) parts.push(result.balls + 'B');
      // 입력값은 던질 때 숫자 3자리로 확인했다.
      html += '<li class="' + (result.strikes === 3 ? 'is-hit' : 'is-used') + '"><b>' + guess + '</b><span>' + (parts.join(' ') || '아웃') + '</span></li>';
    }
    document.getElementById('baseballHistory').innerHTML = html;
  }

  function baseballInputError(guess) {
    if (!/^[0-9]{3}$/.test(guess)) return '숫자 3자리를 입력해 주세요';
    if (guess[0] === guess[1] || guess[0] === guess[2] || guess[1] === guess[2]) return '서로 다른 숫자 3개를 입력해 주세요';
    if (baseballGuesses.indexOf(guess) !== -1) return '이미 던진 숫자입니다';
    return '';
  }

  function submitBaseball(event) {
    event.preventDefault();
    if (baseballDone) return;
    var input = document.getElementById('baseballInput');
    var status = document.getElementById('baseballStatus');
    var guess = input.value.trim();
    // 잘못 넣은 입력은 기회를 쓰지 않는다.
    var error = baseballInputError(guess);
    if (error) {
      status.textContent = error;
      input.focus();
      return;
    }
    if (!baseballSecret) baseballSecret = makeBaseballSecret();
    baseballGuesses.push(guess);
    var result = judgeBaseball(baseballSecret, guess);
    var text = formatBaseballResult(result);
    renderBaseballHistory();
    input.value = '';
    var left = BASEBALL_MAX_TRIES - baseballGuesses.length;
    if (result.strikes === 3) status.textContent = '정답! ' + baseballGuesses.length + '번 만에 맞혔습니다';
    else if (!left) status.textContent = text + '. 아쉬워요, 정답은 ' + baseballSecret + '이었습니다';
    else {
      status.textContent = guess + ': ' + text + '. ' + left + '번 남았습니다';
      input.focus();
      return;
    }
    baseballDone = true;
    input.disabled = true;
    document.getElementById('baseballSubmitBtn').disabled = true;
    // 잠긴 입력칸에 있던 포커스를 결과 문구로 옮긴다. 새 게임 버튼에 두면 이어 누른 Enter 에 결과와 기록이 지워진다.
    status.focus();
  }

  function resetBaseball() {
    baseballSecret = '';
    baseballGuesses = [];
    baseballDone = false;
    var input = document.getElementById('baseballInput');
    input.disabled = false;
    input.value = '';
    document.getElementById('baseballSubmitBtn').disabled = false;
    renderBaseballHistory();
    document.getElementById('baseballStatus').textContent = BASEBALL_MAX_TRIES + '번 남았습니다';
    input.focus();
  }

  // 9. UI 이벤트 바인딩 (인라인 onclick 없이 이벤트 위임으로 처리)
  document.getElementById('gameDock').addEventListener('click', function (event) {
    var btn = event.target.closest('[data-game]');
    if (btn) showGameModal(btn);
  });
  // 누른 곳과 뗀 곳이 다르면 click 의 target 이 공통 조상인 창 바깥 요소가 되므로, 둘 다 바깥이었는지 따로 본다.
  var gameModalPressedOutside = false;
  var gameModalReleasedOutside = false;
  var gameModal = document.getElementById('gameModal');
  gameModal.addEventListener('pointerdown', function (event) {
    gameModalPressedOutside = event.target === event.currentTarget;
    gameModalReleasedOutside = false;
  });
  gameModal.addEventListener('pointerup', function (event) {
    gameModalReleasedOutside = event.target === event.currentTarget;
  });
  gameModal.addEventListener('click', function (event) {
    var clickedOutside = event.target === event.currentTarget && gameModalPressedOutside && gameModalReleasedOutside;
    gameModalPressedOutside = false;
    gameModalReleasedOutside = false;
    // 창 바깥(어두운 부분)이나 ✕를 눌렀을 때만 닫는다.
    if (clickedOutside || event.target.closest('.game-close')) closeGameModal();
  });
  document.getElementById('baseballForm').addEventListener('submit', submitBaseball);
  document.getElementById('baseballResetBtn').addEventListener('click', resetBaseball);
  document.getElementById('weatherLine').addEventListener('click', toggleWeatherExtra);
  document.getElementById('lottoCopyBtn').addEventListener('click', copyLotto);
  document.getElementById('lottoRerollBtn').addEventListener('click', generateLotto);
  document.getElementById('coffeeDec').addEventListener('click', function () { changeCoffeeCount(-1); });
  document.getElementById('coffeeInc').addEventListener('click', function () { changeCoffeeCount(1); });
  document.getElementById('coffeeShuffleBtn').addEventListener('click', startCoffee);
  document.getElementById('coffeeCopyBtn').addEventListener('click', copyCoffeeResult);
  document.getElementById('manualRefreshBtn').addEventListener('click', manualRefresh);

  document.getElementById('coffeeCards').addEventListener('click', function (event) {
    var card = event.target.closest('.coffee-card');
    if (!card || card.disabled) return;
    flipCoffeeCard(Number(card.getAttribute('data-card-index')));
  });

  document.getElementById('lunchBoard').addEventListener('click', function (event) {
    var retryBtn = event.target.closest('[data-action="retry-lunch"]');
    if (retryBtn) {
      if (getSeoulDateKey(new Date()) !== pageLoadDateKey) reloadForNewDay();
      else loadLunchMenus();
      return;
    }
    var likeBtn = event.target.closest('.like-btn[data-like-target]');
    if (likeBtn && !likeBtn.disabled) {
      sendLike(likeBtn.getAttribute('data-like-target'));
      return;
    }
    var img = event.target.closest('.lunch-modal-image[data-modal-index]');
    if (img) {
      showLunchModal(Number(img.getAttribute('data-modal-index')));
    }
  });

  document.getElementById('lunchModalTabs').addEventListener('click', function (event) {
    var tab = event.target.closest('.lunch-modal-tab[data-tab-index]');
    if (tab) selectLunchModalItem(Number(tab.getAttribute('data-tab-index')));
  });

  document.getElementById('lunchModal').addEventListener('click', function (event) {
    if (!event.target.closest('img, .lunch-name, .lunch-modal-tab')) closeLunchModal();
  });

  // 10. 초기화
  // 자정 새로고침으로 붙은 ?refresh= 쿼리는 주소창에 남기지 않는다.
  if (window.location.search.indexOf('refresh=') !== -1) {
    try { history.replaceState(null, '', window.location.pathname); } catch (error) {}
  }
  // 7월 코드로 아직 떠 있는 옛 화면은 깨어날 때 이 값이 오늘 날짜가 아니면 새로고침한다.
  // 그 화면이 "오늘 이미 확인함"으로 속지 않도록 열 때마다 오늘이 아닌 값으로 덮어 둔다.
  try { localStorage.setItem('lunch-last-visit-date', 'reload'); } catch (error) {}
  startCoffee();
  renderBaseballHistory();
  loadVisits();
  loadHoliday();
  loadWeather();
  loadLikes();
  loadLunchMenus();
})();
