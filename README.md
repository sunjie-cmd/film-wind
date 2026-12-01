# 影视风向情报台

静态情报页 + 云端定时采集。每天北京时间 **08:00 / 12:00 / 16:00 / 20:00** 自动抓取 40 个公开数据源，写入 `snapshot.json`，站点随提交自动更新。

---

## 一、仓库结构

```
index.html                分享首页（六条风向 + 扫码入口）
intel.html                完整情报台（三十余个板块）
snapshot.json             数据快照，由 Actions 自动更新
wechat-qr.png             个人微信二维码
scripts/data-gateway.js   采集器（40 个上游，仅用 Node 内置模块）
scripts/update.py         采集管线：聚合 → 校验 → 写快照
.github/workflows/update.yml   定时任务
.nojekyll                 关闭 Jekyll 处理
```

页面里没有任何硬编码域名，分享链接由 `location.href` 动态生成，换域名不用改代码。

---

## 二、首次上线（五步）

### 1. 建空仓库

打开 https://github.com/new

- Repository name 填 `film-wind`
- 可见性选 **Public**（Actions 分钟数无限；选 Private 也行，每月 2000 分钟额度够用）
- **不要**勾选 Add a README / .gitignore / license，否则推送要先 pull

### 2. 建访问令牌

打开 https://github.com/settings/personal-access-tokens/new

- Token name：`film-wind-deploy`
- Expiration：30 days
- Repository access：Only select repositories → 选刚建的 `film-wind`
- Permissions → Repository permissions：
  - **Contents: Read and write**（必需）
  - **Pages: Read and write**（想在网页外开 Pages 才需要，手动开可跳过）
- Generate token，复制 `github_pat_...`（只显示一次）

### 3. 推送代码

```bash
cd "/Users/sunjie/Downloads/workbuddy/2026-11-30-08-42-58/github-site"

git config user.name  "你的名字"
git config user.email "你的GitHub邮箱"

git remote add origin https://github.com/你的用户名/film-wind.git
git push -u origin main
```

推送时终端会要账号密码：

- Username：填 **GitHub 用户名**
- Password：粘贴 **刚才那个 token**（不是登录密码）

> 如果提示 `remote origin already exists`，改用：
> `git remote set-url origin https://github.com/你的用户名/film-wind.git`

### 4. 开启 Pages

仓库页 → **Settings** → 左侧 **Pages**

- Source 选 **Deploy from a branch**
- Branch 选 **main**，目录选 **/ (root)**
- 点 **Save**

等 1–2 分钟，地址是：

```
https://你的用户名.github.io/film-wind/
```

### 5. 手动验证一次采集（关键）

仓库页 → **Actions** → 左侧「更新情报快照」→ 右侧 **Run workflow** → 选 `main` → **Run workflow**

等 1–2 分钟点进这次运行，看最后一段日志。成功的标志是这一行：

```
校验通过：院线 89 条 / 榜单 10 条 / 快照时间 2026-12-01 14:27
```

**如果看到的是**「校验不通过，保留旧快照」或「网关启动失败」，说明 GitHub 的美国 IP 被国内数据源挡了。这种情况不要反复重跑，回来找我换方案（采集退回本机，Pages 只负责托管）。

---

## 三、日常行为

- 定时任务跑成功后会自动 `git commit` 一次，Pages 随之重新部署，链接不变。
- 数据没变化时不产生空提交。
- 采集失败或校验不过时**不提交**，线上继续用上一版快照 —— 宁可显示旧数据，也不显示白板。
- 手动更新随时可以：Actions → Run workflow。

### 已知限制

- GitHub 的 cron 不保证准点，高峰期会延迟数分钟到十几分钟。
- 仓库若连续 60 天无任何提交，GitHub 会自动停用定时任务（本仓库每 4 小时可能提交一次，通常不会触发）。
- 数据源为公开网页抓取，对方改版或风控都会导致抓空；管线已内置「抓空即保留旧数据」保护。

---

## 四、合规

数据来自猫眼专业版 / 红果 / 豆瓣 / 微博等公开页面，仅作情报索引与评论使用。封面与海报版权归原平台与出品方所有，不得用于商业投放物料。
