const express = require('express');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const BlogScraper = require('./scraper');
const { generateExcel } = require('./excelGenerator');

const app = express();

// downloads 폴더 자동 생성
const downloadsDir = path.join(__dirname, 'downloads');
if (!fs.existsSync(downloadsDir)) {
  fs.mkdirSync(downloadsDir, { recursive: true });
}
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 작업 저장소
const jobs = new Map();

// 진단 시작 API
app.post('/api/diagnose', (req, res) => {
  const { username, password, items, mode } = req.body;
  const analysisMode = mode || 'all';

  if (!items || items.length === 0) {
    return res.status(400).json({ error: '링크 목록이 필요합니다.' });
  }

  // 포스팅 진단 포함 시 로그인 필요
  if (analysisMode !== 'rank' && (!username || !password)) {
    return res.status(400).json({ error: '아이디, 비밀번호가 필요합니다.' });
  }

  const jobId = uuidv4();
  jobs.set(jobId, {
    status: 'running',
    progress: [],
    results: null,
    filePath: null,
    error: null
  });

  // 비동기로 스크래핑 실행
  (async () => {
    const job = jobs.get(jobId);
    try {
      const scraper = new BlogScraper(username, password, (progressData) => {
        job.progress.push(progressData);
      });

      const results = await scraper.processAll(items, analysisMode);
      const filePath = await generateExcel(results, jobId);

      job.status = 'completed';
      job.results = results;
      job.filePath = filePath;
      job.progress.push({
        type: 'complete',
        message: `모든 작업 완료! ${results.length}개 링크 처리됨`
      });
    } catch (err) {
      job.status = 'error';
      job.error = err.message;
      job.progress.push({
        type: 'error',
        message: `오류 발생: ${err.message}`
      });
    }
  })();

  res.json({ jobId });
});

// SSE 진행 상황 스트리밍
app.get('/api/progress/:jobId', (req, res) => {
  const { jobId } = req.params;
  const job = jobs.get(jobId);

  if (!job) {
    return res.status(404).json({ error: '작업을 찾을 수 없습니다.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  let sentIndex = 0;

  const interval = setInterval(() => {
    // 새로운 진행 상황 전송
    while (sentIndex < job.progress.length) {
      const data = job.progress[sentIndex];
      res.write(`data: ${JSON.stringify(data)}\n\n`);
      sentIndex++;
    }

    // 완료되면 스트림 종료
    if (job.status === 'completed' || job.status === 'error') {
      clearInterval(interval);
      res.write(`data: ${JSON.stringify({ type: 'end', status: job.status })}\n\n`);
      res.end();
    }
  }, 500);

  req.on('close', () => {
    clearInterval(interval);
  });
});

// Excel 다운로드
app.get('/api/download/:jobId', (req, res) => {
  const { jobId } = req.params;
  const job = jobs.get(jobId);

  if (!job || !job.filePath) {
    return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
  }

  res.download(job.filePath, `블로그진단결과_${new Date().toISOString().slice(0, 10)}.xlsx`);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`서버 실행 중: http://localhost:${PORT}`);
  console.log(`브라우저에서 위 주소를 열어주세요.`);
}).on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`포트 ${PORT}이 이미 사용 중입니다. 다른 포트로 시도합니다...`);
    app.listen(3001, '0.0.0.0', () => {
      console.log(`서버 실행 중: http://localhost:3001`);
    });
  } else {
    console.error('서버 오류:', err);
  }
});
