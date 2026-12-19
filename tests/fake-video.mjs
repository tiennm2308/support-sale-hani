// Synthetic answers for the video agents (dev server and the fake Muse bridge). No real AI is called.
const RESEARCH = {page: {name: 'Sample EV Page (giả)', summary: 'Video dọc 15–30 giây, quay POV một ngày dùng xe, chữ lớn giữa màn hình, giọng thân thiện (giả)', accessed: false,
  formats: ['POV một ngày', 'Trước / sau', 'Hỏi nhanh đáp gọn'], hooks: ['Câu hỏi về chi phí', 'Con số bất ngờ'], pacing: 'Cắt 1.5–2 giây', tone: 'Thân thiện', cta: 'Nhắn tin đặt lái thử'},
  trends: [{name: 'POV: một ngày với xe điện (giả)', what: 'Quay góc nhìn người lái', why: 'Dễ đồng cảm', example: 'https://example.com/sample-reel', fit: 5},
    {name: 'Trước / sau tiền xăng (giả)', what: 'So sánh hoá đơn', why: 'Con số rõ ràng', example: '', fit: 4}],
  options: [{title: 'POV buổi sáng (giả)', concept: 'Một buổi sáng đưa con đi học bằng xe điện', hook: '朝のガソリンスタンド、もう行かない？', format: 'POV', beats: ['Mở cửa garage', 'Sạc tại nhà', 'Chi phí', 'Mời lái thử'], why: 'Hợp phong cách page', seconds: 30, effort: 'dễ'},
    {title: 'Trước / sau chi phí (giả)', concept: 'So sánh tiền xăng và tiền sạc', hook: '月1万円の差', format: 'Trước / sau', beats: ['Hoá đơn xăng', 'Hoá đơn điện', 'Trợ cấp'], why: 'Con số rõ', seconds: 30, effort: 'vừa'},
    {title: 'Hỏi nhanh (giả)', concept: '3 câu khách hay hỏi', hook: 'EVってどうなの？', format: 'Q&A', beats: ['Sạc', 'Quãng đường', 'Giá'], why: 'Giải đáp nhanh', seconds: 30, effort: 'dễ'}],
  cautions: ['Số liệu giả của dev server'], sources: [{title: 'Sample source (giả)', url: 'https://example.com/sample-source'}]};
const CREW = {
  'ĐẠO DIỄN GIỌNG ĐỌC': {direction: 'Giọng ấm, chậm rãi, ngừng nhẹ trước con số (giả)', lines: [{scene: 1, text: 'ガソリン代、気になりませんか？', vi: 'Tiền xăng có làm bạn bận tâm?', tip: 'Nhấn "気になりませんか"', kana: 'ガソリン ダイ、[breath]<strong>キ ニ</strong> ナリ マセ ン カ？', style: '', speed: 1},
    {scene: 2, text: '自宅で充電、静かで快適です。', vi: 'Sạc tại nhà, êm và thoải mái.', tip: 'Đọc vui', kana: 'ジタク デ ジュウデン、シズカ デ カイテキ デス。', style: 'happy', speed: 1.05}]},
  'ĐẠO DIỄN HÌNH ẢNH': {gear: 'Điện thoại 4K 30fps, gimbal nếu có (giả)', shots: [{scene: 1, shot: 'Cột xăng nhìn từ trong xe', angle: 'Ngang tầm mắt', move: 'Lia chậm', place: 'Trạm xăng', props: '', tip: 'Quay buổi sáng'},
    {scene: 2, shot: 'Cắm sạc tại nhà', angle: 'Cận cảnh', move: 'Đứng yên', place: 'Garage', props: 'Cáp sạc', tip: 'Ánh sáng tự nhiên'}], broll: ['Bánh xe lăn', 'Màn hình xe']},
  'PHỤ TRÁCH ÂM THANH': {music: {mood: 'Tươi sáng (giả)', bpm: '105', search: ['upbeat morning', 'acoustic pop'], why: 'Hợp nhịp POV'}, cues: [{scene: 1, sfx: 'Tiếng chim buổi sáng'}], mix: 'Nhạc thấp hơn giọng 12 dB'},
  'PHỤ TRÁCH ĐĂNG BÀI': {caption: '朝の時間、もっと静かに。\n試乗のご予約はDMで🚗 (giả)', hashtags: ['#EV', '#試乗', '#電気自動車'], pinned: 'Lái thử miễn phí, nhắn tin nhé (giả)', time: '19:00–21:00 tối thường ngày', cover: {title: '朝の5分', hint: 'Cảnh cắm sạc buổi sáng'}},
};
// Fake video agents: coordinator plan, one segment, final merge (JSON like the real prompts ask for).
export function fakeVideo(sys, last) {
  if (/NGHIÊN CỨU TREND/.test(sys)) return JSON.stringify(RESEARCH);
  const crew = Object.keys(CREW).find((k) => sys.includes(k));
  if (crew) return JSON.stringify(CREW[crew]);
  if (/ĐIỀU PHỐI SẢN XUẤT, đang duyệt bản cuối/.test(sys)) {
    const parts = JSON.parse(last.match(/CÁC MẢNG ĐÃ LÀM \(JSON\):\n(.*)\n/)[1]);
    const scenes = parts.flatMap((p) => p.scenes);
    scenes.push({type: 'cta', heading: '試乗のご予約はこちら', lines: ['LINEでお気軽に', 'Sample Showroom'], caption: 'お気軽にご連絡ください', narration: 'ご予約お待ちしております。', seconds: 4});
    return JSON.stringify({title: 'Sample video (giả)', scenes, checks: ['Đã bỏ trùng lặp (giả)', 'Tổng thời lượng ≈ yêu cầu (giả)'],
      warnings: ['Số trợ cấp là ví dụ giả: kiểm tra nguồn chính thức trước khi đăng'], post: '電気のある暮らし、はじめませんか？ #EV #試乗 (giả)'});
  }
  if (/ĐIỀU PHỐI SẢN XUẤT/.test(sys)) return JSON.stringify({title: 'Sample video (giả)', goal: 'Mời đặt lái thử (giả)', audience: 'Gia đình (giả)', tone: 'Ấm áp',
    segments: [{role: 'Mở đầu thu hút', task: 'Câu hỏi gây chú ý', seconds: 6, scenes: 1}, {role: 'Lợi ích chính', task: '3 lợi ích', seconds: 8, scenes: 1},
      {role: 'Chi phí & trợ cấp', task: 'So sánh và con số', seconds: 10, scenes: 2}]});
  const role = (sys.match(/MẢNG "([^"]+)"/) || [])[1] || '';
  const scenes = {
    'Mở đầu thu hút': [{type: 'title', heading: 'ガソリン代、高くないですか？', lines: ['家族のクルマ選び'], caption: '毎月の燃料費を見直しませんか', narration: '毎月のガソリン代、気になりませんか。', seconds: 5}],
    'Lợi ích chính': [{type: 'bullets', heading: 'EVの3つのメリット', lines: ['自宅で充電', '静かで快適', '先進の安全機能'], caption: '毎日がもっと快適に', seconds: 6}],
    'Chi phí & trợ cấp': [{type: 'compare', heading: '月々の燃料費（目安）', left: {label: 'ガソリン車', value: '¥15,000'}, right: {label: 'EV（自宅充電）', value: '¥5,000'}, caption: 'サンプルの数値です', seconds: 5},
      {type: 'number', heading: '補助金（目安）', value: '¥650,000', label: '国＋都の合計・サンプル', caption: '条件・期限は要確認', seconds: 5}],
  }[role] || [{type: 'bullets', heading: role, lines: ['Sample'], seconds: 4}];
  return JSON.stringify({scenes, facts: ['Số liệu giả của dev server']});
}
