let currentJobId = null;

// 링크 개수 실시간 표시
document.getElementById('linksInput').addEventListener('input', function () {
  const lines = this.value.trim().split('\n').filter(line => line.trim().length > 0);
  document.getElementById('linkCount').textContent = `입력된 링크: ${lines.length}개`;
});

function parseItems() {
  const text = document.getElementById('linksInput').value.trim();
  const lines = text.split('\n').filter(line => line.trim().length > 0);
  const items = [];

  for (const line of lines) {
    let keyword, url;

    // 1순위: 쉼표 구분
    // 2순위: 탭 구분 (엑셀 복사)
    // 3순위: URL 패턴(http)으로 자동 분리
    const commaIdx = line.indexOf(',');
    const tabIdx = line.indexOf('\t');
    const httpIdx = line.indexOf('http');

    if (commaIdx !== -1 && (commaIdx < httpIdx || httpIdx === -1)) {
      keyword = line.substring(0, commaIdx).trim();
      url = line.substring(commaIdx + 1).trim();
    } else if (tabIdx !== -1) {
      keyword = line.substring(0, tabIdx).trim();
      url = line.substring(tabIdx + 1).trim();
    } else if (httpIdx > 0) {
      keyword = line.substring(0, httpIdx).trim();
      url = line.substring(httpIdx).trim();
    } else {
      alert(`잘못된 형식: "${line}"\n"키워드, URL" 또는 "키워드 URL" 형식으로 입력해주세요.`);
      return null;
    }

    if (!keyword || !url) {
      alert(`잘못된 형식: "${line}"\n키워드와 URL을 모두 입력해주세요.`);
      return null;
    }

    if (!url.startsWith('http')) {
      alert(`잘못된 URL: "${url}"\nhttps://로 시작하는 URL을 입력해주세요.`);
      return null;
    }

    items.push({ keyword, url });
  }

  return items;
}

async function startDiagnosis(mode) {
  mode = mode || 'all';
  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value.trim();
  const items = parseItems();

  // 포스팅 진단 모드에만 로그인 필요
  if (mode !== 'rank' && (!username || !password)) {
    alert('Lablog 아이디와 비밀번호를 입력해주세요.');
    return;
  }

  if (!items || items.length === 0) return;

  // UI 상태 변경
  document.querySelectorAll('.action-btn').forEach(btn => btn.disabled = true);
  document.getElementById('progressSection').style.display = 'block';
  document.getElementById('downloadSection').style.display = 'none';
  document.getElementById('logContainer').innerHTML = '';
  updateProgress(0, items.length);

  try {
    // 작업 시작 요청
    const res = await fetch('/api/diagnose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, items, mode })
    });

    const data = await res.json();
    if (data.error) {
      alert(data.error);
      resetUI();
      return;
    }

    currentJobId = data.jobId;

    // SSE로 진행 상황 수신
    listenProgress(data.jobId, items.length);

  } catch (err) {
    alert('서버 연결 오류: ' + err.message);
    resetUI();
  }
}

function listenProgress(jobId, totalItems) {
  const eventSource = new EventSource(`/api/progress/${jobId}`);

  eventSource.onmessage = (event) => {
    const data = JSON.parse(event.data);

    switch (data.type) {
      case 'status':
        addLog(data.message, 'processing');
        document.getElementById('progressSummary').textContent = data.message;
        break;

      case 'progress':
        updateProgress(data.current - 1, data.total);
        document.getElementById('progressSummary').textContent = data.message;
        addLog(data.message, 'processing');
        break;

      case 'detail':
        addLog(data.message, 'detail');
        break;

      case 'item_done':
        updateProgress(data.current, data.total);
        addLog(data.message, data.status === 'error' ? 'error' : 'done');
        break;

      case 'complete':
        addLog(data.message, 'done');
        document.getElementById('progressSummary').textContent = data.message;
        showDownload(totalItems);
        eventSource.close();
        resetUI();
        break;

      case 'error':
        addLog(data.message, 'error');
        eventSource.close();
        resetUI();
        break;

      case 'end':
        if (data.status === 'completed') {
          showDownload(totalItems);
        }
        eventSource.close();
        resetUI();
        break;
    }
  };

  eventSource.onerror = () => {
    eventSource.close();
    resetUI();
  };
}

function updateProgress(current, total) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  document.getElementById('progressBar').style.width = pct + '%';
  document.getElementById('progressText').textContent = `${current}/${total} (${pct}%)`;
}

function addLog(message, className) {
  const container = document.getElementById('logContainer');
  const entry = document.createElement('div');
  entry.className = `log-entry ${className || ''}`;
  entry.textContent = message;
  container.appendChild(entry);
  container.scrollTop = container.scrollHeight;
}

function showDownload(totalItems) {
  document.getElementById('downloadSection').style.display = 'block';
  document.getElementById('resultSummary').textContent =
    `총 ${totalItems}개 링크 진단 완료! 아래 버튼을 클릭하여 Excel 파일을 다운로드하세요.`;
}

function downloadExcel() {
  if (currentJobId) {
    window.location.href = `/api/download/${currentJobId}`;
  }
}

function resetUI() {
  document.querySelectorAll('.action-btn').forEach(btn => btn.disabled = false);
}
