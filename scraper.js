const { chromium } = require('playwright');

class BlogScraper {
  constructor(username, password, onProgress) {
    this.username = username;
    this.password = password;
    this.onProgress = onProgress || (() => {});
    this.browser = null;
    this.page = null;
  }

  async init() {
    this.browser = await chromium.launch({ headless: true });
    const context = await this.browser.newContext({
      viewport: { width: 1280, height: 900 },
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    });
    this.page = await context.newPage();
  }

  async login() {
    this.onProgress({ type: 'status', message: 'lablog.co.kr 로그인 중...' });

    await this.page.goto('https://lablog.co.kr/login', { waitUntil: 'networkidle' });
    await this.page.waitForTimeout(2000);

    await this.page.fill('#outlined-adornment-id-login', this.username);
    await this.page.fill('#outlined-adornment-pwd-login', this.password);
    await this.page.click('button[type="submit"]');
    await this.page.waitForTimeout(3000);

    const currentUrl = this.page.url();
    if (currentUrl.includes('dashboard')) {
      this.onProgress({ type: 'status', message: 'lablog.co.kr 로그인 완료' });
    } else {
      throw new Error('로그인 실패 - 아이디/비밀번호를 확인해주세요.');
    }
  }

  async diagnosePost(blogUrl) {
    await this.page.goto('https://lablog.co.kr/blog/postDiagnose', { waitUntil: 'networkidle' });
    await this.page.waitForTimeout(2000);

    const input = this.page.locator('.MuiInputBase-input.MuiOutlinedInput-input').first();
    await input.click();
    await input.fill(blogUrl);
    await input.press('Enter');

    await this.page.waitForTimeout(7000);

    const result = await this.page.evaluate(() => {
      const getFieldByLabel = (labelText) => {
        const fieldsets = document.querySelectorAll('fieldset');
        for (const fs of fieldsets) {
          const legend = fs.querySelector('legend');
          if (legend && legend.textContent.trim().includes(labelText)) {
            const input = fs.querySelector('input, textarea');
            if (input) return (input.value || '').trim();
            const parent = fs.parentElement;
            if (parent) {
              const text = parent.textContent.replace(legend.textContent, '').trim();
              if (text) return text;
            }
          }
        }
        const labels = document.querySelectorAll('label, .MuiFormLabel-root, .MuiInputLabel-root');
        for (const label of labels) {
          if (label.textContent.trim().includes(labelText)) {
            const container = label.closest('.MuiFormControl-root') || label.parentElement;
            if (container) {
              const input = container.querySelector('input, textarea');
              if (input) return (input.value || '').trim();
            }
          }
        }
        return '';
      };

      const morphemes = [];
      const tables = document.querySelectorAll('table');
      for (const table of tables) {
        const rows = table.querySelectorAll('tr');
        for (const row of rows) {
          const cells = row.querySelectorAll('td');
          if (cells.length >= 2) {
            for (let i = 0; i < cells.length; i += 2) {
              const word = cells[i]?.textContent?.trim();
              const count = cells[i + 1]?.textContent?.trim();
              if (word && count) morphemes.push({ word, count });
            }
          }
        }
      }

      return {
        title: getFieldByLabel('제목'),
        score: getFieldByLabel('점수'),
        postIndex: getFieldByLabel('게시물 지수'),
        publishDate: getFieldByLabel('발행일'),
        likes: getFieldByLabel('공감수'),
        comments: getFieldByLabel('댓글수'),
        charCount: getFieldByLabel('글자'),
        validImages: getFieldByLabel('유효 이미지') || getFieldByLabel('유효이미지'),
        morphemes: morphemes.slice(0, 20)
      };
    });

    return result;
  }

  // ===== 네이버 순위 확인 =====

  async checkNaverRank(keyword, blogUrl) {
    // 1. 통합검색: 구간명 + 구간 내 순위 (첫 화면만)
    const integrated = await this.searchNaverIntegrated(keyword, blogUrl);

    // 2. 블로그탭: 실제 네이버 블로그탭 화면 기준
    const blogTabRank = await this.searchNaverBlogTab(keyword, blogUrl);

    return {
      integratedRank: integrated.rank > 0 ? integrated.rank : '미노출',
      integratedSection: integrated.section || '',
      blogTab: blogTabRank > 0 ? blogTabRank : '미노출'
    };
  }

  // ===== 통합검색: 구간별 순위 확인 (첫 화면만, 스크롤 없음) =====

  async searchNaverIntegrated(keyword, targetUrl) {
    const naverPage = await this.browser.newPage();
    try {
      await naverPage.goto(
        `https://search.naver.com/search.naver?query=${encodeURIComponent(keyword)}`,
        { waitUntil: 'networkidle' }
      );
      await naverPage.waitForTimeout(3000);

      // 끝까지 스크롤
      let prevHeight = 0;
      let sameCount = 0;
      for (let i = 0; i < 50; i++) {
        await naverPage.mouse.wheel(0, 1000);
        await naverPage.waitForTimeout(600);
        const currentHeight = await naverPage.evaluate(() => document.body.scrollHeight);
        if (currentHeight === prevHeight) {
          sameCount++;
          if (sameCount >= 5) break;
        } else {
          sameCount = 0;
        }
        prevHeight = currentHeight;
      }
      await naverPage.waitForTimeout(1000);

      const result = await naverPage.evaluate((args) => {
        const targetUrl = args.targetUrl;

        // 타겟 URL에서 글번호 추출
        const targetPostMatch = targetUrl.match(/\/(\d{8,})/);
        const targetPostId = targetPostMatch ? targetPostMatch[1] : '';

        // 전체 섹션에 걸쳐 ugcItem 글로벌 카운트
        // (네이버가 ugcItem 1개당 별도 섹션으로 분리하는 구조에 대응)
        const sections = document.querySelectorAll('.api_subject_bx');
        let globalRank = 0;
        let firstSectionName = '';

        for (const section of sections) {
          const items = section.querySelectorAll('[data-template-id="ugcItem"]');
          if (items.length === 0) continue;

          if (!firstSectionName) {
            const titleEl = section.querySelector(
              '.api_title_area .api_title, .api_title_area h2, h2'
            );
            firstSectionName = titleEl ? titleEl.textContent.trim() : '';
          }

          for (const item of items) {
            globalRank++;
            const links = item.querySelectorAll('a[href]');
            for (const link of links) {
              const href = link.href || '';
              if (!href.includes('blog.naver.com')) continue;
              const m = href.match(/\/(\d{8,})/);
              if (m && m[1] === targetPostId) return { section: firstSectionName, rank: globalRank };
            }
          }
        }

        return { section: '', rank: 0 };
      }, { targetUrl });

      // 미노출 시 VIEW 섹션의 "더보기" 클릭 후 확장 페이지에서 검색
      if (result.rank === 0) {
        const targetPostMatch = targetUrl.match(/\/(\d{8,})/);
        const targetPostId = targetPostMatch ? targetPostMatch[1] : '';

        // VIEW 섹션 찾기: ugcItem 중 blog/cafe 링크가 있는 섹션 → 없으면 ugcItem 첫 번째 섹션
        // 찾은 섹션 내에서 "더보기" 텍스트 요소 클릭
        const sectionName = await naverPage.evaluate(() => {
          const sections = document.querySelectorAll('.api_subject_bx');
          let fallbackSection = null;

          for (const section of sections) {
            const items = section.querySelectorAll('[data-template-id="ugcItem"]');
            if (items.length === 0) continue;

            if (!fallbackSection) fallbackSection = section;

            // blog/cafe 링크 존재 여부 확인
            let hasUgcLink = false;
            for (const item of items) {
              for (const link of item.querySelectorAll('a[href]')) {
                const href = link.href || '';
                if (href.includes('blog.naver.com') || href.includes('cafe.naver.com')) {
                  hasUgcLink = true; break;
                }
              }
              if (hasUgcLink) break;
            }
            if (hasUgcLink) { fallbackSection = section; break; }
          }

          if (!fallbackSection) return null;

          const titleEl = fallbackSection.querySelector('.api_title_area .api_title, .api_title_area h2, h2');
          const name = titleEl ? titleEl.textContent.trim() : 'VIEW';

          // 섹션 내 "더보기" 텍스트 요소 클릭 (태그 종류 무관)
          const allEls = fallbackSection.querySelectorAll('a, span, button, div');
          for (const el of allEls) {
            if (el.textContent.trim() === '더보기') {
              (el.closest('a') || el).click();
              return name;
            }
          }
          return null;
        });

        if (sectionName) {
          await naverPage.waitForTimeout(4000);

          // 오버레이 내부 스크롤 (bridge_content 컨테이너)
          let prevScroll = 0;
          let sameCount2 = 0;
          for (let i = 0; i < 50; i++) {
            const scrollInfo = await naverPage.evaluate(() => {
              const container = document.querySelector('.bridge_content, .mod_bridge_layer, [class*="bridge_content"]');
              if (container) {
                container.scrollTop += 1000;
                return { scrollTop: container.scrollTop, scrollHeight: container.scrollHeight, type: 'overlay' };
              }
              // fallback: 메인 페이지 스크롤
              window.scrollBy(0, 1000);
              return { scrollTop: document.documentElement.scrollTop, scrollHeight: document.body.scrollHeight, type: 'body' };
            });
            await naverPage.waitForTimeout(600);
            if (scrollInfo.scrollHeight === prevScroll) {
              sameCount2++;
              if (sameCount2 >= 5) break;
            } else {
              sameCount2 = 0;
            }
            prevScroll = scrollInfo.scrollHeight;
          }
          await naverPage.waitForTimeout(1000);

          // 오버레이 내 ugcItem 순위 카운트 (실제 ugcItem이 있는 컨테이너 사용)
          const viewRank = await naverPage.evaluate((tgtPostId) => {
            let allItems = null;
            const candidates = ['.mod_bridge_layer', '.bridge_content', '[class*="bridge_content"]'];
            for (const sel of candidates) {
              const el = document.querySelector(sel);
              if (el) {
                const items = el.querySelectorAll('[data-template-id="ugcItem"]');
                if (items.length > 0) { allItems = items; break; }
              }
            }
            if (!allItems) allItems = document.querySelectorAll('[data-template-id="ugcItem"]');
            for (let i = 0; i < allItems.length; i++) {
              const links = allItems[i].querySelectorAll('a[href]');
              for (const link of links) {
                const href = link.href || '';
                if (!href.includes('blog.naver.com')) continue;
                const m = href.match(/\/(\d{8,})/);
                if (m && m[1] === tgtPostId) return i + 1;
              }
            }
            return 0;
          }, targetPostId);

          if (viewRank > 0) {
            return { section: sectionName, rank: viewRank };
          }
        }
      }

      return result;
    } finally {
      await naverPage.close();
    }
  }

  // ===== 블로그탭: 통합검색 → 블로그탭 클릭 → 끝까지 스크롤 =====

  async searchNaverBlogTab(keyword, targetUrl) {
    const naverPage = await this.browser.newPage();
    try {
      const targetPostMatch = targetUrl.match(/\/(\d{8,})/);
      const targetPostId = targetPostMatch ? targetPostMatch[1] : '';

      // 1. 통합검색 페이지 이동
      await naverPage.goto(
        `https://search.naver.com/search.naver?query=${encodeURIComponent(keyword)}`,
        { waitUntil: 'networkidle' }
      );
      await naverPage.waitForTimeout(2000);

      // 2. 네비게이션 바에서 '블로그' 탭 클릭
      await naverPage.evaluate(() => {
        const lnb = document.querySelector('#lnb');
        if (!lnb) return;
        const links = lnb.querySelectorAll('a');
        for (const link of links) {
          if (link.textContent.trim() === '블로그') {
            link.click();
            return;
          }
        }
      });
      await naverPage.waitForTimeout(4000);

      // 3. 끝까지 스크롤
      let prevHeight = 0;
      let sameCount = 0;
      for (let i = 0; i < 50; i++) {
        await naverPage.mouse.wheel(0, 1000);
        await naverPage.waitForTimeout(600);
        const currentHeight = await naverPage.evaluate(() => document.body.scrollHeight);
        if (currentHeight === prevHeight) {
          sameCount++;
          if (sameCount >= 5) break;
        } else {
          sameCount = 0;
        }
        prevHeight = currentHeight;
      }
      await naverPage.waitForTimeout(1000);

      // 4. 포스트 ID 기반 순위 확인 (블로그 섹션 내에서만, ugcItem 단위로 카운트)
      const rank = await naverPage.evaluate((tgtPostId) => {
        // 블로그탭 섹션만 선택 (파워링크 등 다른 탭 제외)
        const blogSection = document.querySelector('section.sc_new.sp_nblog._sp_nblog');
        if (!blogSection) return 0;

        // 각 ugcItem이 검색결과 1개 = 순위 1개
        const items = blogSection.querySelectorAll('[data-template-id="ugcItem"]');
        let currentRank = 0;

        for (const item of items) {
          currentRank++;
          const links = item.querySelectorAll('a[href]');
          for (const link of links) {
            const href = link.href || '';
            if (!href.includes('blog.naver.com')) continue;
            const m = href.match(/\/(\d{8,})/);
            if (m && m[1] === tgtPostId) return currentRank;
          }
        }

        return 0;
      }, targetPostId);

      return rank;
    } finally {
      await naverPage.close();
    }
  }

  // ===== 전체 처리 =====

  async processAll(items, mode) {
    mode = mode || 'all';
    const results = [];

    try {
      await this.init();

      // 포스팅 진단 포함 시에만 lablog 로그인
      if (mode !== 'rank') {
        await this.login();
      }

      for (let i = 0; i < items.length; i++) {
        const { keyword, url } = items[i];
        this.onProgress({
          type: 'progress',
          current: i + 1,
          total: items.length,
          message: `[${i + 1}/${items.length}] "${keyword}" 처리 중...`,
          status: 'processing'
        });

        try {
          let diagnosis = {};
          let rank = { integratedRank: '', integratedSection: '', blogTab: '' };

          // 포스팅 진단 (all 또는 diagnose 모드)
          if (mode !== 'rank') {
            this.onProgress({ type: 'detail', message: `  → lablog 포스팅 진단 중...` });
            diagnosis = await this.diagnosePost(url);
          }

          // 순위 분석 (all 또는 rank 모드)
          if (mode !== 'diagnose') {
            this.onProgress({ type: 'detail', message: `  → 네이버 "${keyword}" 순위 확인 중...` });
            rank = await this.checkNaverRank(keyword, url);
          }

          results.push({
            keyword,
            url,
            ...diagnosis,
            integratedRank: rank.integratedRank || '',
            integratedSection: rank.integratedSection || '',
            blogTabRank: rank.blogTab || ''
          });

          // 완료 메시지 생성
          const parts = [];
          if (mode !== 'rank') {
            parts.push(`점수 ${diagnosis.score || '-'}`);
          }
          if (mode !== 'diagnose') {
            const intText = rank.integratedRank && rank.integratedRank !== '미노출'
              ? `통합 ${rank.integratedSection} ${rank.integratedRank}위`
              : '통합 미노출';
            const blogText = rank.blogTab && rank.blogTab !== '미노출'
              ? `블로그탭 ${rank.blogTab}위`
              : '블로그탭 미노출';
            parts.push(`${intText} / ${blogText}`);
          }

          this.onProgress({
            type: 'item_done',
            current: i + 1,
            total: items.length,
            message: `[${i + 1}/${items.length}] "${keyword}" 완료 → ${parts.join(' | ')}`,
            status: 'done'
          });

        } catch (err) {
          results.push({ keyword, url, error: err.message });
          this.onProgress({
            type: 'item_done',
            current: i + 1,
            total: items.length,
            message: `[${i + 1}/${items.length}] "${keyword}" 오류: ${err.message}`,
            status: 'error'
          });
        }

        if (i < items.length - 1) {
          await this.page.waitForTimeout(2000);
        }
      }
    } finally {
      if (this.browser) {
        await this.browser.close();
      }
    }

    return results;
  }
}

module.exports = BlogScraper;
