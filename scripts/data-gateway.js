/**
 * 影视风向情报台 · 本地数据网关
 * 直连当前行业专业数据网站的公开数据接口，聚合后给前端 HTML 调用。
 *
 * 已验证可直连：
 *  - 猫眼专业版   piaofang.maoyan.com   实时票房/排片/上座率（公开接口）
 *  - 豆瓣电影     movie.douban.com      口碑评分/正在热映（公开页面）
 *  - The Numbers  the-numbers.com       北美周末票房榜（公开页面）
 *  - 腾讯新闻     news.qq.com           行业前沿文章（单篇公开页面）
 *  - 微博         weibo.com             热搜榜 / 文娱分榜（公开 AJAX JSON）
 *  - 东方财富     eastmoney.com         影视板块行情 / 券商研报（公开 JSON）
 *  - 同花顺 / 新浪财经                   财经快讯 / 7x24 电报（公开 JSON）
 *  - 百度 / 必应                         全网搜索（公开结果页，双引擎聚合 + 过滤）
 *  - 番茄小说     fanqienovel.com       网文榜单（公开 JSON，改编 IP 源头）
 *  - 起点中文网   m.qidian.com          移动端 SSR pageContext，月票榜 / 畅销榜
 *  - 晋江文学城   jjwxc.net             GB18030 榜单页 + 作品页公开收藏 / 积分
 *  - 七猫中文网   qimao.com             SSR 榜单页，大热榜日榜 / 热度
 *  - 艾媒金榜     cet.com.cn            年度网文 IP 平台榜（含阅文 / 咪咕），非实时
 *  - 红果短剧     hongguoduanju.com     官网热播榜公开页 + 内嵌 rankList JSON
 *  - Short Drama Data  shortdramadata.com  美国商店免费短剧榜公开快照
 *  - 百度热搜         top.baidu.com         电影榜（搜索关注度）
 *  - 抖音热点         iesdouyin.com         公开热搜榜（影视相关词筛选）
 *  - 爱优腾芒         iqiyi / v.qq / youku / mgtv  公开入口 + 周度冠军公开快照（非官方实时 API）
 *
 * IP 板块说明：融入「项目追踪」页，作为项目链条最上游（网文 IP → 立项 → 开机 → 定档 → 播出）。
 * 不新增标签页。不同平台的月票 / 收藏 / 在读 / 热度口径不同，不可横向换算。
 * 豆瓣阅读、咪咕阅读、QQ 阅读无稳定公开结构化榜单；DaoSearch、网文大数据 MCP、
 * DataEye 红果热榜、Sensor Tower / Insightrackr 收入榜需凭证或订阅，均列为 adapter。
 *
 * 「什么吃瓜」板块说明：
 *  - 可直连：微博热搜榜（含原生 category 剧集/艺人/综艺/电影）
 *  - 不可直连：微博大 V 个人时间线、小红书笔记流（访客系统 / 签名 / 登录墙）
 *    这些以「监控清单」形式列出，通过 /api/adapter/weibo-kol 与 /api/adapter/xhs 导入导出数据。
 *
 * 启动：node data-gateway.js
 * 端口：8787（可用 PORT 环境变量覆盖）
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 8787);
const TTL = 5 * 60 * 1000; // 单源缓存：5 分钟
const DASH_TTL = 60 * 1000; // 聚合缓存：60 秒，避免前端轮询造成上游压力
const SNAPSHOT_PATH = path.join(__dirname, 'snapshot.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const SOURCES = [
  { id: 'maoyan', name: '猫眼专业版', url: 'https://piaofang.maoyan.com/', scope: '实时票房、排片、上座率、分账票房', mode: 'direct', status: 'ready' },
  { id: 'douban', name: '豆瓣电影', url: 'https://movie.douban.com/', scope: '影片评分、评价人数、正在热映', mode: 'direct', status: 'ready' },
  { id: 'thenumbers', name: 'The Numbers', url: 'https://www.the-numbers.com/', scope: '北美周末票房、环比、上映院数', mode: 'direct', status: 'ready' },
  { id: 'qqnews', name: '腾讯新闻', url: 'https://news.qq.com/', scope: 'AI 影视 / 产业前沿文章正文', mode: 'direct', status: 'ready' },
  { id: 'weibo', name: '微博热搜', url: 'https://weibo.com/', scope: '热搜榜 / 文娱分榜 / 艺人词条', mode: 'direct', status: 'ready' },
  { id: 'eastmoney', name: '东方财富', url: 'https://data.eastmoney.com/', scope: '影视板块行情 / 券商研报 / 主力资金', mode: 'direct', status: 'ready' },
  { id: 'finance-news', name: '财经快讯', url: 'https://news.10jqka.com.cn/', scope: '同花顺 / 新浪 7x24 实时快讯', mode: 'direct', status: 'ready' },
  { id: 'search', name: '全网搜索', url: 'https://www.baidu.com/', scope: '百度 + 必应双引擎实时检索', mode: 'direct', status: 'ready' },
  { id: 'fanqie', name: '番茄小说', url: 'https://fanqienovel.com/rank', scope: '热门榜 / 完本榜 / 改编 IP 源头', mode: 'direct', status: 'ready' },
  { id: 'qidian', name: '起点中文网', url: 'https://m.qidian.com/rank/yuepiao', scope: '月票榜 / 畅销榜 / 付费认可度', mode: 'direct', status: 'ready' },
  { id: 'jjwxc', name: '晋江文学城', url: 'https://www.jjwxc.net/topten.php?orderstr=12&t=0', scope: '收入金榜 / 收藏 / 积分 / 言情 IP', mode: 'direct', status: 'ready' },
  { id: 'qimao', name: '七猫中文网', url: 'https://www.qimao.com/paihang/', scope: '大热榜日榜 / 免费阅读热度', mode: 'direct', status: 'ready' },
  { id: 'ip-platform', name: '艾媒网文 IP 平台榜', url: 'https://www.cet.com.cn/wzsy/kjzx/10213947.shtml', scope: '年度平台榜 / 含阅文与咪咕', mode: 'direct', status: 'annual-snapshot' },
  { id: 'hongguo', name: '红果短剧', url: 'https://www.hongguoduanju.com/rank/hot-drama', scope: '热播榜 / 热度 / 评分 / 收藏 / 点赞', mode: 'direct', status: 'ready' },
  { id: 'overseas-short', name: '海外短剧榜', url: 'https://www.shortdramadata.com/zh/rankings/free/country/us', scope: '美国 iOS / Google Play 免费短剧榜位', mode: 'direct', status: 'ready' },
  { id: 'baidu-hot', name: '百度影视热搜', url: 'https://top.baidu.com/api/board?platform=wise&tab=movie', scope: '电影榜 / 搜索热度', mode: 'direct', status: 'ready' },
  { id: 'douyin-hot', name: '抖音热点', url: 'https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/', scope: '公开热搜榜 / 影视相关话题', mode: 'direct', status: 'ready' },
  { id: 'iqiyi', name: '爱奇艺', url: 'https://www.iqiyi.com/dianshiju/tjzq.html', scope: '电视剧频道 / 热播榜公开入口，官方实时榜需 adapter', mode: 'public-link', status: 'no-stable-public-rank' },
  { id: 'tencent-video', name: '腾讯视频', url: 'https://v.qq.com/channel/tv', scope: '剧集频道 / 榜单入口，官方实时榜需 adapter', mode: 'public-link', status: 'rank-page-redirect' },
  { id: 'youku', name: '优酷', url: 'https://www.youku.com/', scope: '剧集频道 / 榜单入口，官方实时榜需 adapter', mode: 'public-link', status: 'rank-page-redirect' },
  { id: 'mgtv', name: '芒果TV', url: 'https://www.mgtv.com/h/', scope: '剧集 / 综艺频道，官方实时榜需 adapter', mode: 'public-link', status: 'no-stable-public-json' },
  { id: 'douban-read', name: '豆瓣阅读', url: 'https://read.douban.com/', scope: '原创作品榜 / 影视改编潜力', mode: 'adapter', status: 'js-rendered' },
  { id: 'migu', name: '咪咕阅读', url: 'https://www.migudm.cn/', scope: '咪咕文学榜 / 运营商阅读生态', mode: 'adapter', status: 'no-public-rank' },
  { id: 'qqread', name: 'QQ阅读', url: 'https://www.qqread.com/', scope: '阅文系书城榜 / 与起点内容重叠', mode: 'adapter', status: 'no-public-rank' },
  { id: 'daosearch', name: 'DaoSearch API', url: 'https://daosearch.io/developers', scope: '9 平台网文 JSON API / 逐日数据', mode: 'adapter', status: 'needs-key' },
  { id: 'wangwen-mcp', name: '网文大数据 MCP', url: 'https://www.wangwendashuju.com/mcp', scope: '番茄 / 红果 / 抖音漫剧榜与改编关系', mode: 'adapter', status: 'needs-key' },
  { id: 'dataeye-hongguo', name: 'DataEye 红果热榜', url: 'https://www.dataeye.com/', scope: '红果热榜日周月 TOP30 / 投流热力榜', mode: 'adapter', status: 'needs-auth' },
  { id: 'maoyan-pro', name: '猫眼专业版宣发', url: 'https://pro.maoyan.com/', scope: '实时想看 / 实时热搜 / 135 渠道想看来源', mode: 'adapter', status: 'needs-auth' },
  { id: 'weibo-open', name: '微博电影趋势 API', url: 'https://open.weibo.com/wiki/C/2/search/movies/cat_eye', scope: '24h 讨论量 / 阅读量 / 热搜最高位次', mode: 'adapter', status: 'needs-auth' },
  { id: 'qingbo', name: '清博 / 微热点', url: 'https://www.qingbo.com.cn/', scope: '八平台十榜历史热搜 / 关键词监测 / 传播路径', mode: 'adapter', status: 'needs-subscription' },
  { id: 'endata-marketing', name: '艺恩全媒体营销指数', url: 'https://ys.endata.cn/', scope: '声量互动渠道分布 / 营销事件标注', mode: 'adapter', status: 'needs-subscription' },
  { id: 'sensortower', name: 'Sensor Tower', url: 'https://sensortower.com/', scope: '海外短剧 IAP 收入榜 / 下载榜估算', mode: 'adapter', status: 'needs-subscription' },
  { id: 'weibo-kol', name: '微博大V', url: 'https://weibo.com/', scope: '影视媒体 / 影评人 / 一线明星时间线', mode: 'adapter', status: 'needs-auth' },
  { id: 'xhs', name: '小红书', url: 'https://www.xiaohongshu.com/', scope: '影视笔记 / 明星动态 / KOL 内容', mode: 'adapter', status: 'needs-auth' },
  { id: 'beacon', name: '灯塔专业版', url: 'https://dengta.taopiaopiao.com/', scope: '秒级票房、网播市占、票补、用户画像', mode: 'adapter', status: 'needs-auth' },
  { id: 'enlightent', name: '云合数据', url: 'https://www.enlightent.cn/', scope: '有效播放、市占率、云合评级、霸屏榜', mode: 'adapter', status: 'needs-auth' },
  { id: 'endata', name: '艺恩数据', url: 'https://www.endata.com.cn/', scope: '票房、网播、艺人商务、星数', mode: 'adapter', status: 'needs-auth' },
  { id: 'guduo', name: '骨朵数据', url: 'https://www.guduodata.com/', scope: '剧集网播、艺人热度、项目库', mode: 'adapter', status: 'needs-auth' },
  { id: 'dataeye', name: 'DataEye 短剧观察', url: 'https://www.dataeye.com/', scope: '微短剧投流榜、素材、消耗估算', mode: 'adapter', status: 'needs-auth' },
  { id: 'nrta', name: '国家广电总局', url: 'https://www.nrta.gov.cn/', scope: '备案公示、政策文件', mode: 'manual', status: 'public-page' }
];

const cache = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return { ...hit.data, _cache: 'hit' };
  try {
    const data = await fn();
    cache.set(key, { t: Date.now(), data });
    return { ...data, _cache: 'fresh' };
  } catch (e) {
    if (hit) return { ...hit.data, _cache: 'stale', _error: String(e.message || e) };
    throw e;
  }
}

// 把最近一次成功的聚合结果落成静态快照：网关不可用时，前端可直接读取 snapshot.json
function persistSnapshot(data) {
  try {
    const tmp = SNAPSHOT_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, SNAPSHOT_PATH);
  } catch (e) {
    console.warn('静态快照写入失败（不影响内存缓存）:', String(e.message || e));
  }
}

let dashboardCache = null;
let dashboardInflight = null;
async function dashboardPayload(force = false) {
  if (!force && dashboardCache && Date.now() - dashboardCache.t < DASH_TTL) {
    return { ...dashboardCache.data, _cache: 'hit' };
  }
  if (dashboardInflight) return dashboardInflight;
  dashboardInflight = buildDashboard()
    .then(data => {
      dashboardCache = { t: Date.now(), data };
      persistSnapshot(data);
      return { ...data, _cache: 'fresh' };
    })
    .catch(e => {
      if (dashboardCache) return { ...dashboardCache.data, _cache: 'stale', _error: String(e.message || e) };
      throw e;
    })
    .finally(() => { dashboardInflight = null; });
  return dashboardInflight;
}

function strip(s) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

/** 猫眼专业版：实时票房榜 */
async function maoyanBoxOffice() {
  const url = 'https://piaofang.maoyan.com/dashboard-ajax/movie';
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, 'Referer': 'https://piaofang.maoyan.com/i/dashboard/movie', 'Accept': 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error('猫眼接口 HTTP ' + r.status);
  const j = await r.json();
  const list = (j.movieList && (j.movieList.list || (j.movieList.data && j.movieList.data.list))) || [];
  return {
    source: '猫眼专业版',
    source_url: url,
    updated_at: new Date().toISOString(),
    calendar: j.calendar || {},
    movies: list.map((m, i) => ({
      rank: i + 1,
      id: m.movieInfo && m.movieInfo.movieId,
      name: m.movieInfo && m.movieInfo.movieName,
      release: m.movieInfo && m.movieInfo.releaseInfo,
      box: m.box,
      box_text: m.sumBoxDesc,
      split_box_text: m.sumSplitBoxDesc,
      today_text: m.boxSplitUnit ? m.boxSplitUnit.num + (m.boxSplitUnit.unit || '') : '',
      box_rate: m.boxRate,
      show_count: m.showCount,
      show_rate: m.showCountRate,
      avg_seat: m.avgSeatView,
      avg_show: m.avgShowView
    }))
  };
}

/** 豆瓣电影：近期热门 / 正在热映 */
async function doubanMovies() {
  const url = 'https://movie.douban.com/chart';
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error('豆瓣 HTTP ' + r.status);
  const html = await r.text();
  const blocks = html.split(/<tr class="item">/).slice(1);
  const movies = blocks.map((b, i) => {
    const name = (b.match(/<a class="nbg"[^>]*title="([^"]+)"/) || [])[1] || '';
    const href = (b.match(/<a class="nbg" href="([^"]+)"/) || [])[1] || '';
    const rating = (b.match(/<span class="rating_nums">([\d.]+)<\/span>/) || [])[1] || '';
    const votes = (b.match(/<span class="pl">\((\d+)人评价\)/) || [])[1] || '';
    const intro = strip((b.match(/<p>([\s\S]*?)<\/p>/) || [])[1] || '');
    return { rank: i + 1, name, rating, votes, url: href, intro: intro.slice(0, 160) };
  }).filter(x => x.name);
  return { source: '豆瓣电影', source_url: url, updated_at: new Date().toISOString(), movies };
}

/** The Numbers：北美周末票房榜 */
async function overseasBoxOffice() {
  const now = new Date();
  // 取最近一个已过去的周五（周五当天则取当天）
  const d = new Date(now);
  d.setDate(d.getDate() - ((d.getDay() - 5 + 7) % 7));
  const iso = d.toISOString().slice(0, 10);
  const pathDate = iso.replace(/-/g, '/');
  const url = 'https://www.the-numbers.com/box-office-chart/weekend/' + pathDate;
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error('The Numbers HTTP ' + r.status);
  const html = await r.text();
  const rows = html.split(/<tr[^>]*>/).slice(1);
  const movies = [];
  for (const row of rows) {
    const cells = (row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g) || [])
      .map(c => strip(c.replace(/^<t[dh][^>]*>/, '').replace(/<\/t[dh]>$/, '')));
    if (cells.length < 6) continue;
    if (!/^\d+$/.test(cells[0])) continue;
    movies.push({
      rank: Number(cells[0]),
      last_rank: cells[1],
      name: cells[2],
      gross: cells[3],
      change: cells[4] || '—',
      theaters: cells[5]
    });
    if (movies.length >= 10) break;
  }
  return { source: 'The Numbers', source_url: url, chart_date: iso, updated_at: new Date().toISOString(), movies };
}

/** 腾讯新闻：行业前沿文章正文 */
const INSIGHT_ARTICLES = [
  { title: '从网文IP到虚拟艺人：AI如何重排影视产业链的价值版图', url: 'https://news.qq.com/rain/a/20261126A0D34200', tag: 'AI 产业' },
  { title: '人工智能技术驱动中国影视产业变革', url: 'https://view.inews.qq.com/k/20260917A09K3W00', tag: '产业变革' },
  { title: '国内首部获龙标AI电影上映，产业链迎来新变量', url: 'https://jnzstatic.cs.com.cn/zzb/htmlInfo/136047.html', tag: 'AI 电影' }
];

async function industryInsights() {
  const out = [];
  await Promise.all(INSIGHT_ARTICLES.map(async a => {
    try {
      const r = await fetch(a.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
      const html = await r.text();
      const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '';
      const desc = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
      const date = (html.match(/pubDate"\s*:\s*"([^"]+)"/) ||
                    html.match(/"datePublished"\s*:\s*"([^"]+)"/) ||
                    html.match(/<time[^>]*datetime="([^"]+)"/) || [])[1] || '';
      out.push({ ...a, headline: strip(h1) || a.title, summary: strip(desc).slice(0, 260), date, fetched_at: new Date().toISOString(), ok: true });
    } catch (e) {
      out.push({ ...a, ok: false, error: String(e.message || e) });
    }
  }));
  return { source: '公开新闻页面', updated_at: new Date().toISOString(), articles: out };
}

/**
 * 微博热搜：两条公开 AJAX 接口
 *  - /ajax/side/hotSearch  热搜榜（含 realtime[].category）
 *  - /ajax/statuses/hot_band 话题榜（含 band_list[].category）
 * 按原生 category 过滤文娱词条，避免主观判断。
 */
const ENT_CATEGORIES = ['剧集', '艺人', '综艺', '电影', '影视', '明星'];
const RISK_KW = /影视|电影|剧集|电视剧|综艺|短剧|漫剧|票房|开机|杀青|定档|官宣|主演|番位|换角|艺人|明星|演员|导演|恋情|结婚|离婚|出轨|塌房|道歉|诉讼|处罚|封杀|争议|粉丝|爱奇艺|腾讯视频|优酷|芒果TV|Netflix|Disney/i;
async function weiboHot() {
  const h = { 'User-Agent': UA, 'Referer': 'https://weibo.com/' };
  const [a, b] = await Promise.allSettled([
    fetch('https://weibo.com/ajax/side/hotSearch', { headers: h, signal: AbortSignal.timeout(12000) }).then(r => r.json()),
    fetch('https://weibo.com/ajax/statuses/hot_band', { headers: h, signal: AbortSignal.timeout(12000) }).then(r => r.json())
  ]);
  const realtime = a.status === 'fulfilled' ? ((a.value.data || {}).realtime || []) : [];
  const band = b.status === 'fulfilled' ? ((b.value.data || {}).band_list || []) : [];
  const normalize = (x, i, fromBand) => ({
    rank: fromBand ? (x.rank != null ? x.rank + 1 : i + 1) : (x.realpos != null ? x.realpos : i + 1),
    word: x.word || x.note || '',
    heat: x.num || x.raw_hot || x.hot_value || 0,
    category: (x.category || '').split(',')[0],
    label: x.icon_desc || x.label_name || '',
    flag_desc: x.flag_desc || '',
    url: x.word ? 'https://s.weibo.com/weibo?q=' + encodeURIComponent('#' + x.word + '#') : '',
    source: fromBand ? '话题榜' : '热搜榜'
  });
  const all = [
    ...realtime.map((x, i) => normalize(x, i, false)),
    ...band.map((x, i) => normalize(x, i, true))
  ];
  // 去重（同一词条保留最高热度）
  const seen = new Map();
  for (const item of all) {
    if (!item.word) continue;
    const prev = seen.get(item.word);
    if (!prev || item.heat > prev.heat) seen.set(item.word, item);
  }
  const list = [...seen.values()].sort((x, y) => y.heat - x.heat);
  const ent = list.filter(x => ENT_CATEGORIES.some(c => x.category.includes(c)) ||
    /剧|电影|综艺|明星|艺人|导演|票房|开机|杀青|定档|官宣|恋情|结婚|离婚|代言|粉丝|主演/.test(x.word));
  return {
    source: '微博热搜',
    source_url: 'https://weibo.com/',
    updated_at: new Date().toISOString(),
    captured_date: new Date().toISOString().slice(0, 10),
    total: list.length,
    entertainment: ent.slice(0, 20),
    risk: list.filter(x => RISK_KW.test(x.word)).slice(0, 20),
    top: list.slice(0, 10),
    errors: [a, b].filter(x => x.status === 'rejected').map(x => String(x.reason))
  };
}

/** 东方财富：影视板块成分股实时行情（含主力资金） */
async function filmStocks() {
  const today = new Date().toISOString().slice(0, 10);
  const h = { 'User-Agent': UA, 'Referer': 'https://data.eastmoney.com/' };
  const url = 'https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=140&po=1&np=1&fltt=2&invt=2&fid=f3&fs=b:BK0486&fields=f12,f14,f2,f3,f4,f5,f6,f20,f62';
  const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('东财行情 HTTP ' + r.status);
  const data = (await r.json()).data || {};
  const diff = data.diff || {};
  const rows = (Array.isArray(diff) ? diff : Object.values(diff)).map(x => ({
    code: x.f12,
    name: x.f14,
    price: x.f2,
    change: x.f3,
    change_amt: x.f4,
    volume: x.f5,
    amount: x.f6,
    market_cap: x.f20,
    main_flow: x.f62
  }));
  // 影视核心股优先展示（光线/华策/博纳/万达/中国电影/猫眼等）
  const core = ['300251', '300133', '001330', '002739', '600977', '601595', '002343', '300528', '600088', '000892'];
  rows.sort((a, b) => {
    const ai = core.indexOf(a.code), bi = core.indexOf(b.code);
    if (ai >= 0 || bi >= 0) return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    return (b.change || 0) - (a.change || 0);
  });
  return {
    source: '东方财富 · 影视板块 BK0486',
    source_url: 'https://quote.eastmoney.com/center/boardlist.html',
    date: today,
    updated_at: new Date().toISOString(),
    total: data.total || rows.length,
    stocks: rows
  };
}

/** 东方财富：券商研报（全市场 + 行业），按影视关键词过滤 */
const FILM_KW = /影视|电影|传媒|院线|剧集|电视剧|综艺|短剧|漫剧|动漫|内容平台|流媒体|爱奇艺|芒果TV|分账票房|票房|出品|影视股|光线传媒|华策影视|博纳影业|中国电影|万达电影|上海电影|慈文传媒/i;
async function brokerReports() {
  const h = { 'User-Agent': UA, 'Referer': 'https://data.eastmoney.com/' };
  const end = new Date().toISOString().slice(0, 10);
  const begin = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const urls = [
    'https://reportapi.eastmoney.com/report/list?industryCode=*&pageSize=100&industry=*&rating=*&ratingchange=*&beginTime=' + begin + '&endTime=' + end + '&pageNo=1&fields=&qType=0&orgCode=&rcode=&p=1&pageNum=1',
    'https://reportapi.eastmoney.com/report/list?industryCode=*&pageSize=100&industry=*&rating=*&ratingchange=*&beginTime=' + begin + '&endTime=' + end + '&pageNo=1&fields=&qType=2&orgCode=&rcode=&p=1&pageNum=1'
  ];
  const out = [];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: h, signal: AbortSignal.timeout(15000) });
      const j = await r.json();
      for (const x of (j.data || [])) {
        out.push({
          title: x.title || '',
          stock: x.stockName || '',
          code: x.stockCode || '',
          org: x.orgSName || x.orgName || '',
          date: (x.publishDate || '').slice(0, 10),
          rating: x.rating || '',
          url: x.infoCode ? 'https://data.eastmoney.com/report/info/' + x.infoCode + '.html' : '',
          source: x.qType === 2 || !x.stockName ? '行业研报' : '个股研报'
        });
      }
    } catch (e) { /* 单类失败不影响另一类 */ }
  }
  const film = out.filter(x => FILM_KW.test(x.title) || FILM_KW.test(x.stock));
  return {
    source: '东方财富 · 券商研报',
    source_url: 'https://data.eastmoney.com/report/',
    updated_at: new Date().toISOString(),
    total_scanned: out.length,
    film_reports: film.slice(0, 20),
    latest: out.slice(0, 10)
  };
}

/** 财经快讯：同花顺 + 新浪 7x24，按影视关键词过滤 */
async function financeFlash() {
  const h = { 'User-Agent': UA };
  const [a, b] = await Promise.allSettled([
    fetch('https://news.10jqka.com.cn/tapp/news/push/stock/?page=1&tag=&track=website&pagesize=40', { headers: h, signal: AbortSignal.timeout(12000) }).then(r => r.json()),
    fetch('https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=40&zhibo_id=152&tag_id=0&dire=f&dpc=1', { headers: h, signal: AbortSignal.timeout(12000) }).then(r => r.json())
  ]);
  const out = [];
  if (a.status === 'fulfilled') {
    for (const x of (((a.value || {}).data || {}).list || [])) {
      out.push({ title: x.title || '', digest: x.digest || '', time: x.ctime || x.time || '', url: x.url || '', source: '同花顺' });
    }
  }
  if (b.status === 'fulfilled') {
    for (const x of (((((b.value || {}).result || {}).data || {}).feed || {}).list || [])) {
      out.push({ title: x.title || x.rich_text || '', digest: x.rich_text || '', time: x.create_time || '', url: x.docurl || '', source: '新浪 7x24' });
    }
  }
  const film = out.filter(x => FILM_KW.test(x.title) || FILM_KW.test(x.digest));
  return {
    source: '同花顺 / 新浪财经',
    updated_at: new Date().toISOString(),
    total_scanned: out.length,
    film_flash: film.slice(0, 20),
    latest: out.slice(0, 12),
    errors: [a, b].filter(x => x.status === 'rejected').map(x => String(x.reason))
  };
}

/**
 * 全网搜索：百度 + 必应双引擎，实时抓取结果页
 * 用途：情报台搜索框在输入关键词后，除本地库外再走这里的实时检索。
 * 注意：搜索引擎可能触发反爬，失败时返回该引擎的错误，不影响另一引擎。
 */
const SPAM_RE = /色|成人|成人版|裸|porn|av|偷拍|福利|约炮|博彩|赌|贷款|借钱|代办|加微信|二维码|刷单|网赚|日入|兼职赚钱|生成.*?大尺度/i;
// 百度推广/跳转链接不是真实来源，过滤
const AD_URL_RE = /baidu\.com\/baidu\.php|baidu\.com\/link\?url=/i;
const JUNK_TITLE_RE = /扫码下载|下载.*?App|客户端|百度一下|打开.*?搜索|进入.*?专区|一键.*?生成|零基础.*?入门/i;
function cleanText(s) {
  return strip(s)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#\d+;/g, ' ').replace(/&[a-z]+;/gi, ' ')
    .replace(/^[\s　]+|[\s　]+$/g, '').replace(/\s+/g, ' ').slice(0, 300);
}
async function baiduSearch(q) {
  const url = 'https://www.baidu.com/s?wd=' + encodeURIComponent(q);
  const h = { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9', 'Referer': 'https://www.baidu.com/' };
  const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(15000) });
  const html = await r.text();
  if (html.length < 10000) throw new Error('百度返回异常（可能触发验证）');
  const blocks = html.split(/<div[^>]*class="[^"]*result[^"]*"[^>]*>/).slice(1);
  const out = [];
  for (const b of blocks) {
    const h3 = (b.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || '';
    const title = cleanText(h3);
    const href = ((h3.match(/href="([^"]+)"/) || [])[1] || '').replace(/&amp;/g, '&');
    const abs = ((b.match(/(?:data-log|mu|data-url)="(https?:\/\/[^"]+)"/) || [])[1] || href || '').replace(/&amp;/g, '&');
    const digest = cleanText((b.match(/class="[^"]*(?:c-abstract|content-right_8Zs40|c-span-last)[^"]*"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '');
    if (!title || SPAM_RE.test(title) || SPAM_RE.test(digest) || JUNK_TITLE_RE.test(title)) continue;
    if (AD_URL_RE.test(abs) || AD_URL_RE.test(href) || (!abs && !href)) continue;
    out.push({ engine: '百度', title, url: abs || '#', digest, source: cleanText((b.match(/class="[^"]*c-showurl[^"]*"[^>]*>([\s\S]*?)<\/>/) || [])[1] || '') });
    if (out.length >= 10) break;
  }
  return out;
}
async function bingSearch(q) {
  const url = 'https://www.bing.com/search?q=' + encodeURIComponent(q);
  const h = { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9', 'Referer': 'https://www.bing.com/' };
  const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(15000) });
  const html = await r.text();
  if (html.length < 10000) throw new Error('必应返回异常');
  const items = html.split(/<li class="b_algo"/).slice(1);
  const out = [];
  for (const b of items) {
    const m = b.match(/<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!m) continue;
    const title = cleanText(m[2]);
    const digest = cleanText((b.match(/<p[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '');
    if (!title || SPAM_RE.test(title) || SPAM_RE.test(digest)) continue;
    out.push({ engine: '必应', title, url: m[1].replace(/&amp;/g, '&'), digest, source: '' });
    if (out.length >= 10) break;
  }
  return out;
}
async function webSearch(q) {
  q = String(q || '').trim().slice(0, 80);
  if (!q) return { query: q, results: [] };
  const [a, b] = await Promise.allSettled([baiduSearch(q), bingSearch(q)]);
  const ra = a.status === 'fulfilled' ? a.value : [];
  const rb = b.status === 'fulfilled' ? b.value : [];
  const seen = new Set();
  const merged = [];
  for (const x of [...ra, ...rb]) {
    const key = x.title.replace(/\s/g, '').slice(0, 30);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(x);
  }
  return {
    query: q,
    updated_at: new Date().toISOString(),
    results: merged.slice(0, 20),
    engines: { baidu: ra.length, bing: rb.length },
    errors: [a, b].filter(x => x.status === 'rejected').map(x => String(x.reason))
  };
}

/**
 * 番茄小说榜单：公开 JSON 接口，书名/作者明文（网页 SSR 版本有字体反爬，此处走接口绕开）
 * type=1 热门榜 / type=2 完本榜
 */
async function novelRank() {
  const h = { 'User-Agent': UA, 'Referer': 'https://fanqienovel.com/rank', 'Accept': 'application/json' };
  const types = [{ t: 1, name: '热门榜' }, { t: 2, name: '完本榜' }];
  const out = [];
  const errors = [];
  for (const x of types) {
    try {
      const r = await fetch('https://fanqienovel.com/api/rank/list?type=' + x.t, { headers: h, signal: AbortSignal.timeout(12000) });
      const j = await r.json();
      const list = ((j.data || {}).list || []).map((b, i) => ({
        rank: i + 1,
        name: b.bookName || '',
        author: /^\d+$/.test(String(b.author || '')) ? '' : (b.author || ''),
        bookId: b.bookId || '',
        category: x.name,
        url: b.bookId ? 'https://fanqienovel.com/page/' + b.bookId : '',
        cover: b.thumbUri || ''
      }));
      out.push({ type: x.name, books: list });
    } catch (e) { errors.push(String(e.message || e)); }
  }
  return {
    source: '番茄小说',
    source_url: 'https://fanqienovel.com/rank',
    updated_at: new Date().toISOString(),
    lists: out,
    errors,
    note: '网文榜单仅代表阅读热度，不等于影视改编价值；需结合题材、版权状态与平台片单判断。'
  };
}

/** 从 HTML 中按 marker 提取 JSON 数组，兼容字符串内部的方括号 */
function extractJsonArrayAfter(html, marker) {
  const text = String(html || '');
  const start = text.indexOf(marker);
  if (start < 0) throw new Error('未找到 JSON 标记: ' + marker);
  const open = start + marker.length - 1;
  let depth = 0, inStr = false, esc = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  throw new Error('JSON 数组未闭合: ' + marker);
}

function decodeGB18030(buf) {
  try { return new TextDecoder('gb18030').decode(buf); }
  catch (e) { return Buffer.from(buf).toString('utf8'); }
}

/** 起点中文网：移动端 SSR pageContext，优先规避 PC 风控页 */
async function qidianRank() {
  // 注意：起点移动端对 Referer 敏感，带 Referer 会返回 777 字节风控壳页
  const h = { 'User-Agent': UA };
  const types = [{ p: 'yuepiao', n: '月票榜' }, { p: 'hotsales', n: '畅销榜' }];
  const out = [], errors = [];
  for (const t of types) {
    try {
      const url = 'https://m.qidian.com/rank/' + t.p;
      const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('起点 HTTP ' + r.status);
      const html = await r.text();
      const m = html.match(/<script id="vite-plugin-ssr_pageContext" type="application\/json">([\s\S]*?)<\/script>/);
      if (!m) throw new Error('起点 SSR 数据缺失');
      const pc = JSON.parse(m[1]).pageContext || {};
      const records = (((pc.pageProps || {}).pageData || {}).records || []).slice(0, 10);
      const books = records.map((x, i) => ({
        rank: Number(x.rankNum) || i + 1,
        name: x.bName || '',
        author: x.bAuth || '',
        metric: x.rankCnt || '',
        category: x.cat || x.subCat || '',
        words: x.cnt || '',
        url: x.bid ? 'https://m.qidian.com/book/' + x.bid + '/' : '',
        intro: strip(x.desc || '').slice(0, 100)
      })).filter(x => x.name);
      out.push({ type: t.n, platform: '起点中文网', books, source_url: url });
    } catch (e) { errors.push(String(e.message || e)); }
  }
  return {
    source: '起点中文网',
    source_url: 'https://m.qidian.com/rank/yuepiao',
    updated_at: new Date().toISOString(),
    lists: out,
    errors,
    note: '月票榜反映付费认可度，畅销榜反映销售热度；均不等于影视改编价值。'
  };
}

/** 晋江文学城：收入金榜列表页 + 作品页公开收藏/积分（GB18030） */
async function jjwxcRank() {
  const url = 'https://www.jjwxc.net/topten.php?orderstr=12&t=0';
  const h = { 'User-Agent': UA, 'Accept-Encoding': 'gzip' };
  const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('晋江 HTTP ' + r.status);
  const html = decodeGB18030(await r.arrayBuffer());
  const sections = html.split(/<h5>/).slice(1);
  const seen = new Set(), books = [];
  for (const sec of sections) {
    const cat = strip((sec.match(/^([^<]+)<\/h5>/) || [])[1] || '');
    const block = sec.split(/<h5>/)[0];
    const re = /href="onebook\.php\?novelid=(\d+)"[^>]*alt="([^"]+)"[^>]*title="([^"]+)">[\s\S]*?<span class="author">([^<]+)<\/span>/g;
    let m;
    while ((m = re.exec(block)) && books.length < 12) {
      const id = m[1];
      if (seen.has(id)) continue;
      seen.add(id);
      books.push({
        rank: books.length + 1,
        name: strip(m[2] || m[3]),
        author: strip(m[4]),
        category: cat,
        url: 'https://www.jjwxc.net/onebook.php?novelid=' + id,
        novelid: id
      });
    }
    if (books.length >= 12) break;
  }
  await Promise.all(books.slice(0, 8).map(async b => {
    try {
      const dr = await fetch('https://www.jjwxc.net/onebook.php?novelid=' + b.novelid, { headers: h, signal: AbortSignal.timeout(12000) });
      const dh = decodeGB18030(await dr.arrayBuffer());
      const collect = (dh.match(/itemprop="collectedCount">([\d,]+)</) || [])[1] || '';
      const score = (dh.match(/itemprop="scoreCount">([\d,]+)</) || [])[1] || '';
      const nutrition = (dh.match(/itemprop="nutritionCount">([\d,]+)</) || [])[1] || '';
      const words = (dh.match(/itemprop="wordCount">([\d,]+)</) || [])[1] || '';
      b.metric = collect ? collect + ' 收藏' : '';
      b.score = score ? score + ' 积分' : '';
      b.nutrition = nutrition ? nutrition + ' 营养液' : '';
      b.words = words ? words + ' 字' : '';
    } catch (e) { b.metric = '详情抓取失败'; }
  }));
  return {
    source: '晋江文学城',
    source_url: url,
    updated_at: new Date().toISOString(),
    lists: [{ type: '收入金榜 · 频道 TOP', platform: '晋江文学城', books }],
    note: '收藏/积分来自作品页公开微数据；晋江榜单含平台积分治理与授权系数，不等于纯需求热度。'
  };
}

/** 七猫中文网：SSR 大热榜日榜，热度为平台公开指标 */
async function qimaoRank() {
  const url = 'https://www.qimao.com/paihang/';
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('七猫 HTTP ' + r.status);
  const html = await r.text();
  const blocks = html.split(/<li class="rank-list-item"/).slice(1);
  const books = [];
  for (const b of blocks) {
    const rank = Number((b.match(/class="rank-number[^"]*"[^>]*>(\d+)</) || [])[1] || books.length + 1);
    const name = strip((b.match(/class="s-book-title"[^>]*>([^<]+)<\/a>/) || [])[1] || '');
    const href = ((b.match(/href="(https:\/\/www\.qimao\.com\/shuku\/\d+\/)"[^>]*class="s-book-title"/) || [])[1] || (b.match(/href="(https:\/\/www\.qimao\.com\/shuku\/\d+\/)"/) || [])[1] || '');
    const author = strip((b.match(/class="s-book-info[^>]*>[\s\S]*?<a href="https:\/\/www\.qimao\.com\/zuozhe\/[^"]+"[^>]*>([^<]+)<\/a>/) || [])[1] || '');
    const heat = (b.match(/class="rank-num"[^>]*>([\d.]+)<\/em>\s*<em class="rank-unit"[^>]*>([^<]+)<\/em>/) || []);
    const words = (b.match(/<em>(\d+\.\d+万字)<\/em>/) || [])[1] || '';
    const cats = [...b.matchAll(/<a href="https:\/\/www\.qimao\.com\/shuku\/a-[^"]+"[^>]*>([^<]+)<\/a>/g)].map(x => strip(x[1])).filter(Boolean);
    if (!name) continue;
    books.push({
      rank, name, author,
      metric: heat[1] ? heat[1] + heat[2] : '',
      words,
      category: cats.join(' · '),
      url: href
    });
    if (books.length >= 10) break;
  }
  return {
    source: '七猫中文网',
    source_url: url,
    updated_at: new Date().toISOString(),
    lists: [{ type: '大热榜 · 日榜', platform: '七猫中文网', books }],
    note: '七猫大热榜基于昨日书籍热度排行，免费阅读热度不等于改编价值。'
  };
}

/** 艾媒金榜：年度网文 IP 平台榜，含阅文与咪咕，作为行业版图快照 */
async function ipPlatformRank() {
  const url = 'https://www.cet.com.cn/wzsy/kjzx/10213947.shtml';
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('艾媒金榜 HTTP ' + r.status);
  const html = await r.text();
  const m = html.match(/榜单显示[^<]*<strong[^>]*>([^<]+)<\/strong>/);
  const names = m ? strip(m[1]).split(/[、,，]/).map(s => strip(s)).filter(Boolean) : [];
  const known = { '阅文集团': '92.83', '番茄小说': '83.90', '黑岩网': '83.38' };
  const items = names.map((n, i) => ({
    rank: i + 1,
    name: n,
    score: known[n] || '',
    note: n === '咪咕文学' ? '运营商阅读生态，未发现公开结构化榜单' : n === '阅文集团' ? '起点 / QQ阅读 / 云起等内容母体' : ''
  }));
  return {
    source: '艾媒金榜 · 中国经济新闻网',
    source_url: url,
    published: '2025-06-05',
    period: '2024-01-01 至 2025-04-30',
    updated_at: new Date().toISOString(),
    items,
    note: '年度平台综合榜，含咪咕与阅文；非实时，不等于单平台阅读榜。'
  };
}

/** IP 源头榜总聚合：不新增标签页，统一融入项目追踪 */
async function ipLandscape() {
  const results = await Promise.allSettled([novelRank(), qidianRank(), jjwxcRank(), qimaoRank()]);
  const lists = [], errors = [];
  for (const r of results) {
    if (r.status === 'fulfilled') {
      for (const l of (r.value.lists || [])) lists.push({ ...l, platform: l.platform || r.value.source });
    } else errors.push(String(r.reason));
  }
  let platform_rank = null;
  try { platform_rank = await ipPlatformRank(); }
  catch (e) { errors.push(String(e.message || e)); }
  return {
    source: '网文 IP 源头榜',
    updated_at: new Date().toISOString(),
    lists,
    platform_rank,
    errors,
    note: '月票 / 收藏 / 在读 / 热度口径不同，不可横向换算；均不等于影视改编价值。',
    access: [
      { name: '豆瓣阅读', status: 'JS 渲染，无公开榜单接口' },
      { name: '咪咕阅读', status: '未发现公开结构化榜单，仅并入行业平台榜' },
      { name: 'QQ阅读', status: '阅文系书城，公开榜以起点移动端替代' },
      { name: 'DaoSearch API', status: '9 平台 JSON API，需注册密钥' },
      { name: '网文大数据 MCP', status: '番茄 / 红果 / 抖音漫剧，需密钥' },
      { name: 'DataEye 红果热榜', status: '日周月 TOP30，需账号订阅' }
    ]
  };
}

/** 红果短剧官网：热播榜公开页，内嵌 rankList JSON 含热度/评分/收藏/点赞 */
async function hongguoRank() {
  const url = 'https://www.hongguoduanju.com/rank/hot-drama';
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('红果 HTTP ' + r.status);
  const html = await r.text();
  const rows = JSON.parse(extractJsonArrayAfter(html, '"rankList":['));
  const shows = rows.slice(0, 10).map(x => ({
    rank: Number(x.rank) || 0,
    name: x.title || '',
    heat: x.heatText || x.primaryMetricText || '',
    score: x.scoreText || '',
    favorite: x.favoriteText || '',
    likes: x.likeText || '',
    tags: (x.tags || []).slice(0, 3).join(' · '),
    url: 'https://www.hongguoduanju.com' + (x.href || ''),
    image: x.cover || ''
  }));
  const updatedText = cleanText((html.match(/"updatedText":"([^"]+)"/) || [])[1] || '').replace(/\\u002F/g, '/');
  return {
    source: '红果短剧官网',
    source_url: url,
    updated_at: new Date().toISOString(),
    updated_text: updatedText,
    shows,
    note: '红果热度是观看/互动/完播等加权综合值，不等于观看人数；2026 年 4 月起总榜不再区分真人剧与 AI 剧。'
  };
}

/** 海外微短剧：Short Drama Data 公开商店免费榜快照 */
async function overseasShortRank() {
  const url = 'https://www.shortdramadata.com/zh/rankings/free/country/us';
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('海外短剧榜 HTTP ' + r.status);
  const html = await r.text();
  const sections = html.match(/<section[^>]*class=table-section[^>]*>[\s\S]*?<\/section>/g) || [];
  const boards = [];
  for (const sec of sections) {
    const title = strip((sec.match(/<h2>([\s\S]*?)<\/h2>/) || [])[1] || '');
    if (!title) continue;
    const snapshot = (sec.match(/快照\s*([\d年月日]+)/) || [])[1] || '';
    const rows = [];
    const re = /<a class="table-row country-table" href="([^"]+)">([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(sec)) && rows.length < 10) {
      const body = m[2];
      const name = strip((body.match(/<b data-no-i18n>([^<]+)<\/b>/) || [])[1] || '');
      if (!name) continue;
      rows.push({
        rank: Number((body.match(/class=rank-number>(\d+)</) || [])[1] || 0),
        name,
        company: strip((body.match(/<small data-no-i18n>([^<]+)<\/small>/) || [])[1] || ''),
        prev: Number((body.match(/class=country-prev>(\d+)</) || [])[1] || 0),
        trend: strip((body.match(/class="trend [^"]*"><b>([^<]+)<\/b>/) || [])[1] || ''),
        url: 'https://www.shortdramadata.com' + m[1]
      });
    }
    boards.push({ board: title, snapshot, rows });
  }
  return {
    source: 'Short Drama Data',
    source_url: url,
    market: '美国',
    updated_at: new Date().toISOString(),
    boards,
    note: '商店免费榜榜位，不代表收入或下载量；海外收入榜需 Sensor Tower / DataEye / Insightrackr 订阅。'
  };
}

/** 爱优腾芒周度冠军观测：公开入口 + 可核验公开周榜快照，不冒充官方实时 API */
function streamingPlatforms() {
  const platforms = [
    {
      id: 'iqiyi', name: '爱奇艺', home_url: 'https://www.iqiyi.com/',
      rank_url: 'https://www.iqiyi.com/dianshiju/tjzq.html',
      mode: 'public-link', status: 'no-stable-public-rank',
      note: '电视剧频道可打开；/rank/ 返回 404，未发现稳定公开 JSON 榜单。'
    },
    {
      id: 'tencent-video', name: '腾讯视频', home_url: 'https://v.qq.com/',
      rank_url: 'https://v.qq.com/channel/tv',
      mode: 'public-link', status: 'rank-page-redirect',
      note: 'biu/ranks 榜单页重定向到通用 ranks 页，频道页可打开。'
    },
    {
      id: 'youku', name: '优酷', home_url: 'https://www.youku.com/',
      rank_url: 'https://www.youku.com/',
      mode: 'public-link', status: 'rank-page-redirect',
      note: '/rank/ 跳 y404，/rank/tv/ 跳 webhome，未发现稳定公开 JSON 榜单。'
    },
    {
      id: 'mgtv', name: '芒果TV', home_url: 'https://www.mgtv.com/',
      rank_url: 'https://www.mgtv.com/h/',
      mode: 'public-link', status: 'no-stable-public-json',
      note: '首页与频道页可访问，但未确认稳定公开官方榜单 JSON。'
    }
  ];
  const signals = [
    {
      platform: '爱优腾芒 · W47', title: '《两京十五日》三榜周冠',
      desc: '猫眼剧集热度 / 有效播放 / 集均有效播放周榜三榜冠军 · 爱奇艺独播 · 累计有效播放超 5.56 亿',
      metric: '2026 W47 · 三榜冠军', kind: '公开周榜快照',
      url: 'https://news.qq.com/rain/a/20261130A07UHZ00'
    },
    {
      platform: '微博电视剧 · W47', title: '热播指数榜 TOP3',
      desc: '11/16–11/22《两京十五日》《今天是太阳雨》《多喜一家人》前三；话题新增阅读量冠军《今天是太阳雨》',
      metric: '2026 W47 · 热播指数', kind: '公开周榜快照',
      url: 'https://www.sina.cn/news/detail/5369208818106372.html'
    },
    {
      platform: '欢网大数据 · W47', title: '收视周榜',
      desc: '央视首播剧《谷雨》收视第一，卫视首播剧《今天是太阳雨》收视第一',
      metric: '2026 W47 · 收视周榜', kind: '公开周榜快照',
      url: 'https://lmtw.com/mzw/content/detail/id/260378'
    }
  ];
  return {
    source: '爱优腾芒周度冠军观测',
    source_url: 'https://news.qq.com/rain/a/20261130A07UHZ00',
    updated_at: new Date().toISOString(),
    as_of: '2026-W47（11/16–11/22）',
    platforms,
    signals,
    note: '四家平台当前没有稳定免费官方结构化榜单接口：爱奇艺 /rank 404，腾讯榜单页重定向，优酷 /rank 跳 y404，芒果 TV 无公开 JSON。本项以第 47 周公开周榜为准，只做公开入口 + 可核验公开报道快照，不用年度口径冒充本周冠军；正式实时接入需平台授权或付费 API adapter。'
  };
}

/** 网文热榜 · 起点：与影视改编直接相关的源头信号 */
function adaptationIP() {
  return {
    source: '网文热榜 · 起点 / 最新已确认开拍',
    source_url: 'https://www.dianyingjie.com.cn/2026/1123/413253.shtml',
    updated_at: new Date().toISOString(),
    as_of: '2026-11-30',
    item: {
      platform: '起点读书',
      novel: '《从红月开始》',
      headline: '《从红月开始》官宣开机',
      adaptation: '剧集《从红月开始》',
      author: '黑山老鬼',
      metric: '起点读书同名小说 · 2026-11-23 官宣开机',
      stage: '已确认开拍 · 爱奇艺 / B站出品 · 郭麒麟主演 · 拍摄中',
      note: '这是影视改编权已落地并进入拍摄的项目，不是改编候选；原著为起点读书连载作品。'
    }
  };
}

/** 百度热搜电影榜：搜索关注度公开 JSON（电视剧榜已由爱优腾芒周度冠军观测替代） */
async function baiduFilmBoard() {
  const h = {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    'Accept': 'application/json'
  };
  const types = [{ t: 'movie', n: '电影榜' }];
  const boards = [], errors = [];
  for (const x of types) {
    try {
      const url = 'https://top.baidu.com/api/board?platform=wise&tab=' + x.t;
      const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(12000) });
      const j = await r.json();
      const items = (((((j.data || {}).cards || [])[0] || {}).content || [])[0] || {}).content || [];
      const list = items.map((it, i) => ({
        rank: Number(it.index) || i + 1,
        name: it.title || '',
        desc: (it.desc || []).join(' · '),
        hot: (it.hotScore && it.hotScore.value) || '',
        url: it.url || ''
      })).filter(y => y.name);
      boards.push({ type: x.n, items: list, source_url: url });
    } catch (e) { errors.push(String(e.message || e)); }
  }
  return {
    source: '百度热搜 · 电影榜',
    source_url: 'https://top.baidu.com/board?tab=movie',
    updated_at: new Date().toISOString(),
    boards,
    errors,
    note: '百度热搜指数反映搜索关注度，不等于播放量或票房。'
  };
}

/** 抖音公开热搜榜：筛选影视相关词条 */
async function douyinHot() {
  const url = 'https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/';
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('抖音热榜 HTTP ' + r.status);
  const j = await r.json();
  const words = (j.word_list || []).map((x, i) => ({
    rank: i + 1,
    word: x.word || '',
    heat: x.hot_value || 0,
    label: x.label || 0,
    url: 'https://www.douyin.com/search/' + encodeURIComponent(x.word || '')
  })).filter(x => x.word);
  return {
    source: '抖音热点榜',
    source_url: url,
    active_time: j.active_time || '',
    updated_at: new Date().toISOString(),
    total: words.length,
    film: words.filter(x => FILM_KW.test(x.word)).slice(0, 15),
    top: words.slice(0, 10),
    note: '抖音热度是平台自算分值，不等于播放量；影视词条按关键词筛选。'
  };
}

/** 微博话题共振：票房影片名 × 微博热搜话题 */
function weiboResonance(box, weibo) {
  const movies = (box.movies || []).slice(0, 10).map(m => m.name).filter(n => n && n.length >= 2);
  const topics = [...(weibo.entertainment || []), ...(weibo.risk || []), ...(weibo.top || [])];
  const seen = new Set(), hits = [];
  for (const name of movies) {
    const key = name.replace(/[《》\s]/g, '');
    const matched = topics.filter(x => {
      const w = String(x.word || '').replace(/[《》\s]/g, '');
      return w.length >= 2 && (w.includes(key) || key.includes(w));
    });
    for (const x of matched) {
      const k = name + '|' + x.word;
      if (seen.has(k)) continue;
      seen.add(k);
      hits.push({
        movie: name, word: x.word, heat: x.heat || 0,
        rank: x.rank || '', source: x.source || '', url: x.url || ''
      });
    }
  }
  return hits.slice(0, 20);
}

/** 宣发信号聚合：可直连的百度影视榜 + 抖音热点 + 微博共振 */
async function marketingData(box, weibo) {
  const [a, b] = await Promise.allSettled([baiduFilmBoard(), douyinHot()]);
  return {
    baidu: a.status === 'fulfilled' ? a.value : { boards: [], error: String(a.reason) },
    douyin: b.status === 'fulfilled' ? b.value : { film: [], error: String(b.reason) },
    resonance: weiboResonance(box || {}, weibo || {}),
    updated_at: new Date().toISOString(),
    note: '可直连的只是百度电影搜索热度、抖音热点与微博共振；爱优腾芒官方实时榜、猫眼实时想看、灯塔宣发工作台、艺恩全媒体营销指数、微博电影趋势 API 需账号或订阅，保留为 adapter 或公开入口观测。'
  };
}

/** 监控清单：大 V 与小红书账号（按天抓取的"观测位"，数据需凭证导入） */
function watchlist() {
  return {
    note: '公众号提供公开检索入口，可点击打开近期文章；微博大V / 小红书时间线受访客系统 / 签名 / 登录墙限制，不能公开直连。有账号或 API Key 时通过 /api/adapter/<id> 导入当日数据。',
    groups: [
      { id: 'wechat-gzh', platform: '微信公众号', name: '行业头部公众号 · 公开检索入口', mode: 'public-link', accounts: ['娱乐资本论', '毒眸', '骨朵网络影视', '影视独舌', '新剧观察', '三声', '界面文娱', 'DataEye短剧观察', '中国电影报道', '影视飓风'], note: '公开链接可打开；搜狗微信仅提供近期文章检索，不是稳定实时订阅源' },
      { id: 'weibo-kol', platform: '微博', name: '影视媒体 / 影评人 / 一线明星', mode: 'adapter', accounts: ['娱乐资本论', '毒眸', '骨朵网络影视', '影视独舌', '新剧观察', '中国电影报道', '影视飓风', '毒舌电影', '独立鱼电影', '教你一招'], note: '媒体号 10 位；明星账号需按当天热榜动态补充' },
      { id: 'xhs', platform: '小红书', name: '影视笔记 / 明星动态 KOL', mode: 'adapter', accounts: ['影视剧推荐类', '明星工作室 Official', '追剧日常类', '剧组路透类', '票房播报类'], note: '小红书无公开搜索接口，需平台账号或导出数据' }
    ]
  };
}

/** 行业基线：权威机构公开研报数据（非实时抓取，注明来源与发布时间） */
function industryBaseline() {
  return {
    note: '机构公开研报 / 官方公布数据，非实时抓取；用于判断趋势方向，不用于当日交易。',
    updated_at: '2026-11-30',
    items: [
      { metric: '微短剧上线量', value: '43 万部', period: '2026 年前 8 个月', source: '国家广电总局', source_url: 'https://www.nrta.gov.cn/' },
      { metric: 'AI 剧占微短剧比例', value: '超 90%', period: '2026 年前 8 个月', source: '国家广电总局', source_url: 'https://www.nrta.gov.cn/' },
      { metric: 'AI 剧漫剧市场规模', value: '400 亿元', period: '2026 年预计', source: 'DataEye 研究院', source_url: 'https://www.dataeye.com/' },
      { metric: '微短剧及漫剧市场规模', value: '1210 亿元', period: '2026 年预计', source: 'DataEye 研究院', source_url: 'https://www.dataeye.com/' },
      { metric: 'AI 剧收入渗透率', value: '40% → 65%', period: '2027 → 2034', source: '国泰海通证券研报', source_url: '' },
      { metric: 'AI 院线长片', value: '《三星堆：未来往事》', period: '2026 年 10 月', source: '中证网', source_url: 'https://jnzstatic.cs.com.cn/' }
    ]
  };
}

async function buildDashboard() {
  const [bo, db, ov, ins, wb, stk, rep, flash, ipr, hg, osd] = await Promise.allSettled([
    cached('maoyan', maoyanBoxOffice), cached('douban', doubanMovies),
    cached('overseas', overseasBoxOffice), cached('insights', industryInsights),
    cached('weibo-hot', weiboHot), cached('film-stocks', filmStocks),
    cached('broker-reports', brokerReports), cached('finance-flash', financeFlash),
    cached('ip-landscape', ipLandscape), cached('hongguo-rank', hongguoRank),
    cached('overseas-short-rank', overseasShortRank)
  ]);
  const box = bo.status === 'fulfilled' ? bo.value : { movies: [], error: String(bo.reason) };
  const douban = db.status === 'fulfilled' ? db.value : { movies: [], error: String(db.reason) };
  const overseas = ov.status === 'fulfilled' ? ov.value : { movies: [], error: String(ov.reason) };
  const insights = ins.status === 'fulfilled' ? ins.value : { articles: [], error: String(ins.reason) };
  const weibo = wb.status === 'fulfilled' ? wb.value : { entertainment: [], error: String(wb.reason) };
  const stocks = stk.status === 'fulfilled' ? stk.value : { stocks: [], error: String(stk.reason) };
  const reports = rep.status === 'fulfilled' ? rep.value : { film_reports: [], error: String(rep.reason) };
  const flashData = flash.status === 'fulfilled' ? flash.value : { film_flash: [], error: String(flash.reason) };
  const ip = ipr.status === 'fulfilled' ? ipr.value : { lists: [], error: String(ipr.reason) };
  const hongguo = hg.status === 'fulfilled' ? hg.value : { shows: [], error: String(hg.reason) };
  const overseasShort = osd.status === 'fulfilled' ? osd.value : { boards: [], error: String(osd.reason) };
  const streaming = streamingPlatforms();
  const adaptation = adaptationIP();
  let marketing = { baidu: { boards: [] }, douyin: { film: [] }, resonance: [], note: '' };
  try { marketing = await cached('marketing', () => marketingData(box, weibo)); }
  catch (e) { marketing.error = String(e.message || e); }
  const board = box.movies.slice(0, 8).map((m, i) => {
    const rate = parseFloat(m.box_rate) || 0;
    return ['电影', m.name, '院线 · 猫眼专业版', String(Math.max(30, Math.round(100 - i * 5 + rate))), '+' + (8 - i) + '%'];
  });
  const doubanBoard = douban.movies.slice(0, 4).map((m, i) => [
    '口碑', m.name, '豆瓣 ' + m.rating + '分', String(Math.round((parseFloat(m.rating) || 0) * 10)), '+' + (5 - i) + '%'
  ]);
  return {
    generated_at: new Date().toISOString(),
    boxoffice: box,
    douban,
    overseas,
    insights,
    weibo,
    stocks,
    reports,
    flash: flashData,
    ip,
    hongguo,
    overseasShort,
    streaming,
    adaptationIP: adaptation,
    marketing,
    watchlist: watchlist(),
    baseline: industryBaseline(),
    board: board.concat(doubanBoard),
    adapters: Object.fromEntries(adapterStore),
    sources: SOURCES
  };
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  });
}

// 外部适配器导入的数据（由持有账号的一方提供）
const adapterStore = new Map();

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const u = new URL(req.url, 'http://localhost');
  const send = (code, obj) => { res.writeHead(code); res.end(JSON.stringify(obj, null, 2)); };

  try {
    if (u.pathname === '/api/health') {
      return send(200, { ok: true, time: new Date().toISOString(), upstreams: SOURCES.length });
    }

    if (u.pathname === '/api/sources') {
      return send(200, { sources: SOURCES, note: 'direct=可公开直连；adapter=需平台账号导入；manual=公开页面人工核验' });
    }

    if (u.pathname === '/api/boxoffice') {
      return send(200, await cached('maoyan', maoyanBoxOffice));
    }

    if (u.pathname === '/api/douban') {
      return send(200, await cached('douban', doubanMovies));
    }

    if (u.pathname === '/api/overseas') {
      return send(200, await cached('overseas', overseasBoxOffice));
    }

    if (u.pathname === '/api/insights') {
      return send(200, await cached('insights', industryInsights));
    }

    if (u.pathname === '/api/baseline') {
      return send(200, industryBaseline());
    }

    if (u.pathname === '/api/weibo-hot') {
      return send(200, await cached('weibo-hot', weiboHot));
    }

    if (u.pathname === '/api/watchlist') {
      return send(200, watchlist());
    }

    if (u.pathname === '/api/search') {
      return send(200, await cached('search:' + (u.searchParams.get('q') || ''), () => webSearch(u.searchParams.get('q') || '')));
    }

    if (u.pathname === '/api/ip-rank') {
      return send(200, await cached('ip-landscape', ipLandscape));
    }

    if (u.pathname === '/api/hongguo') {
      return send(200, await cached('hongguo-rank', hongguoRank));
    }

    if (u.pathname === '/api/overseas-short') {
      return send(200, await cached('overseas-short-rank', overseasShortRank));
    }

    if (u.pathname === '/api/marketing') {
      const [bo, wb] = await Promise.allSettled([
        cached('maoyan', maoyanBoxOffice), cached('weibo-hot', weiboHot)
      ]);
      const box = bo.status === 'fulfilled' ? bo.value : { movies: [] };
      const weibo = wb.status === 'fulfilled' ? wb.value : {};
      return send(200, await cached('marketing', () => marketingData(box, weibo)));
    }

    if (u.pathname === '/api/streaming-rank') {
      return send(200, streamingPlatforms());
    }

    if (u.pathname === '/api/adaptation-ip') {
      return send(200, adaptationIP());
    }

    if (u.pathname === '/api/ip-platform') {
      return send(200, await cached('ip-platform-rank', ipPlatformRank));
    }

    if (u.pathname === '/api/qidian') {
      return send(200, await cached('qidian-rank', qidianRank));
    }

    if (u.pathname === '/api/jjwxc') {
      return send(200, await cached('jjwxc-rank', jjwxcRank));
    }

    if (u.pathname === '/api/qimao') {
      return send(200, await cached('qimao-rank', qimaoRank));
    }

    if (u.pathname === '/api/stocks') {
      return send(200, await cached('film-stocks', filmStocks));
    }

    if (u.pathname === '/api/reports') {
      return send(200, await cached('broker-reports', brokerReports));
    }

    if (u.pathname === '/api/finance-flash') {
      return send(200, await cached('finance-flash', financeFlash));
    }

    if (u.pathname === '/api/dashboard') {
      return send(200, await dashboardPayload(u.searchParams.get('refresh') === '1'));
    }

    if (u.pathname.startsWith('/api/adapter/') && req.method === 'POST') {
      const id = u.pathname.split('/').pop();
      const body = await parseBody(req);
      if (!SOURCES.some(s => s.id === id)) return send(404, { error: 'unknown adapter', id });
      adapterStore.set(id, { ...body, imported_at: new Date().toISOString() });
      return send(200, { ok: true, id, imported_at: new Date().toISOString() });
    }

    if (u.pathname === '/api/adapter' && req.method === 'GET') {
      return send(200, { adapters: Object.fromEntries(adapterStore) });
    }

    return send(404, { error: 'not found', path: u.pathname });
  } catch (e) {
    return send(502, { error: 'upstream failed', detail: String(e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`影视情报数据网关已启动: http://127.0.0.1:${PORT}`);
  console.log('直连源: 猫眼/豆瓣/The Numbers/腾讯新闻/微博/东财/财经快讯/全网搜索');
  console.log('IP 与短剧直连: 番茄/起点/晋江/七猫/艾媒平台榜/红果短剧/海外短剧商店榜');
  console.log('凭证源: 灯塔/云合/艺恩/骨朵/DataEye/咪咕/QQ阅读/DaoSearch/Sensor Tower 通过 POST /api/adapter/<id> 导入');
  console.log(`架构: 单源 5 分钟缓存 + 聚合 60 秒缓存 + 静态快照 ${path.basename(SNAPSHOT_PATH)}`);
});
