const ExcelJS = require('exceljs');
const path = require('path');

async function generateExcel(results, jobId) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('포스팅 진단 결과');

  // 헤더 정의
  sheet.columns = [
    { header: '메인키워드', key: 'keyword', width: 18 },
    { header: '블로그 링크', key: 'url', width: 45 },
    { header: '통합검색 구간', key: 'integratedSection', width: 22 },
    { header: '통합검색 순위', key: 'integratedRank', width: 14 },
    { header: '블로그탭 순위', key: 'blogTabRank', width: 14 },
    { header: '제목', key: 'title', width: 35 },
    { header: '점수', key: 'score', width: 10 },
    { header: '게시물 지수', key: 'postIndex', width: 12 },
    { header: '발행일', key: 'publishDate', width: 14 },
    { header: '공감수', key: 'likes', width: 10 },
    { header: '댓글수', key: 'comments', width: 10 },
    { header: '글자 수', key: 'charCount', width: 12 },
    { header: '유효 이미지', key: 'validImages', width: 12 },
    { header: '주요 형태소', key: 'morphemesSummary', width: 50 },
    { header: '오류', key: 'error', width: 30 }
  ];

  // 헤더 스타일
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF2E7D32' }
  };
  headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
  headerRow.height = 28;

  // 데이터 행 추가
  for (const row of results) {
    const morphemesSummary = row.morphemes
      ? row.morphemes.map(m => `${m.word}(${m.count})`).join(', ')
      : '';

    const dataRow = sheet.addRow({
      keyword: row.keyword || '',
      url: row.url || '',
      integratedSection: row.integratedSection || '',
      integratedRank: row.integratedRank || '',
      blogTabRank: row.blogTabRank || '',
      title: row.title || '',
      score: row.score || '',
      postIndex: row.postIndex || '',
      publishDate: row.publishDate || '',
      likes: row.likes || '',
      comments: row.comments || '',
      charCount: row.charCount || '',
      validImages: row.validImages || '',
      morphemesSummary: morphemesSummary,
      error: row.error || ''
    });

    // 순위에 따른 색상 강조
    const intCell = dataRow.getCell('integratedRank');
    const blogCell = dataRow.getCell('blogTabRank');
    const sectionCell = dataRow.getCell('integratedSection');

    if (row.integratedRank && row.integratedRank !== '미노출') {
      intCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE8F5E9' }
      };
      intCell.font = { bold: true, color: { argb: 'FF2E7D32' } };
      sectionCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE8F5E9' }
      };
      sectionCell.font = { bold: true, color: { argb: 'FF2E7D32' } };
    } else if (row.integratedRank === '미노출') {
      intCell.font = { color: { argb: 'FFB71C1C' } };
    }

    if (row.blogTabRank && row.blogTabRank !== '미노출' && row.blogTabRank !== '-') {
      blogCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE3F2FD' }
      };
      blogCell.font = { bold: true, color: { argb: 'FF1565C0' } };
    }

    if (row.error) {
      dataRow.getCell('error').font = { color: { argb: 'FFB71C1C' } };
    }
  }

  // 테두리 적용
  sheet.eachRow((row) => {
    row.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        left: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        bottom: { style: 'thin', color: { argb: 'FFE0E0E0' } },
        right: { style: 'thin', color: { argb: 'FFE0E0E0' } }
      };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
  });

  // 자동 필터
  sheet.autoFilter = {
    from: 'A1',
    to: `O${results.length + 1}`
  };

  // 파일 저장
  const filePath = path.join(__dirname, 'downloads', `진단결과_${jobId}.xlsx`);
  await workbook.xlsx.writeFile(filePath);

  return filePath;
}

module.exports = { generateExcel };
