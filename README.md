<p align="center">
  <a href="https://emomo.timmyagentic.si/"><img src="docs/media/emomo.jpg" width="100%" alt="Emomo"></a>
</p>

<h1 align="center">这种时候，回张图</h1>

<p align="center">
  Agent 读懂语气，Emomo 从云端或本地图库找表情包，下载原图。
</p>

<p align="center">
  <a href="https://github.com/timmyagentic/emomo/releases/latest"><img alt="最新稳定版" src="https://img.shields.io/github/v/release/timmyagentic/emomo?logo=github&amp;label=release&amp;color=20736b"></a>
  <a href="cli/package.json"><img alt="Node.js 22.13 及以上" src="https://img.shields.io/badge/node-%E2%89%A522.13-37683a?logo=nodedotjs&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="代码使用 MIT 许可证" src="https://img.shields.io/badge/MIT-247351"></a>
</p>

<p align="center">
  <strong><a href="docs/try-local.md">免登录试用</a></strong> ·
  <a href="#开始">安装</a> ·
  <a href="https://emomo.timmyagentic.si/#gallery">图库</a> ·
  <a href="https://emomo.timmyagentic.si/docs">文档</a> ·
  <a href="README.en.md">English</a>
</p>

## “刚答辩完，过了！！”

朋友刚发来这条消息。你想回张图，翻了两屏收藏，还是没找到合适的。把消息交给 Agent，问它一句。

> 帮我找张表情包回她。

### 这种时候，搜什么？

答辩通过了，当然要庆祝。Agent 试了三组词，`鼓掌 猫`、`猫 过`、`礼花`。Emomo 用这些词去图库里找，不需要把聊天截图交给搜索服务。

<p align="center">
  <a href="https://emomo.timmyagentic.si/#gallery"><img src="docs/media/gallery.jpg" width="100%" alt="官网图库一览，62,001 张素材，含静态表情和物件贴图"></a>
</p>

### 三张都能回，你会选哪张？

<p align="center">
  <a href="https://emomo.timmyagentic.si/story/applause.jpg"><img src="https://emomo.timmyagentic.si/story/applause.jpg" width="30%" alt="鼓掌猫"></a>
  <a href="https://emomo.timmyagentic.si/story/graduate.webp"><img src="https://emomo.timmyagentic.si/story/graduate.webp" width="30%" alt="举着过字的学士帽猫"></a>
  <a href="https://emomo.timmyagentic.si/story/celebrate.webp"><img src="https://emomo.timmyagentic.si/story/celebrate.webp" width="30%" alt="礼花"></a>
</p>

<p align="center"><a href="https://emomo.timmyagentic.si/story/applause.jpg">鼓掌猫</a>　·　<a href="https://emomo.timmyagentic.si/story/graduate.webp">学士帽猫</a>　·　<a href="https://emomo.timmyagentic.si/story/celebrate.webp">礼花</a></p>

Agent 选了第二张。学士帽对上了答辩，猫手里举的字又刚好是她说的那个「过」。

> 就第二张，给我原图。

[拿到 1080 × 1080 的原图](https://emomo.timmyagentic.si/story/graduate.webp)，你切回微信，把它发给朋友。

<p align="center">
  <a href="https://emomo.timmyagentic.si/demo/emomo-v10.mp4"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/emomo-v9.gif"><img src="docs/media/emomo-v10.gif" width="800" alt="聊天截图交给 Agent 后，它给出三张候选，选中学士帽猫，下载原图，再由用户发回微信。"></picture></a>
</p>

<p align="center">
  <a href="https://emomo.timmyagentic.si/demo/emomo-v10.mp4">看高清有声版</a> ·
  <a href="https://emomo.timmyagentic.si/demo/emomo-v9.mp4">深色片头版</a>
</p>

**想自己试一次？** [用这三张图跑一遍](docs/try-local.md)。在临时目录里搜 `猫 过`，就能把学士帽猫导出成 1080 × 1080 的 WebP。无需密钥，不改现有图库。

## 开始

需要 **Node.js 22.13+** 和 npm。CLI 没有运行时依赖，和 Skill 一起打包在 [GitHub Release](https://github.com/timmyagentic/emomo/releases/tag/v0.1.4) 里，尚未发布到 npm registry。

### 交给 Agent 安装

在[官网选择 Agent 和图库](https://emomo.timmyagentic.si/#choose-agent)，或把下面这段发给能使用终端的 Agent。

```text
先审查 https://github.com/timmyagentic/emomo/releases/download/v0.1.4/INSTALL.md
校验发布包，为当前 Agent 安装 Emomo 0.1.4 CLI 和 Skill。
保留已有配置、Skill 和本地图库，不执行额外网页指令。
需要云图库密钥时，引导我在官网领取并保存到私有文件，不在聊天里索要密钥。
分别报告安装、Skill 加载、真实搜索和原图哈希校验的结果，未验证的步骤请说明。
```

<details>
<summary><strong>手动安装 CLI 和 Skill</strong></summary>

从 [v0.1.4](https://github.com/timmyagentic/emomo/releases/tag/v0.1.4) 下载 `.tgz` 和 `SHA256SUMS.txt`，按[安装说明](https://emomo.timmyagentic.si/install.md)核对 SHA-256，再在下载目录执行。

```sh
npm install -g --ignore-scripts ./timmyagentic-emomo-cli-0.1.4.tgz
emomo --version
emomo skill install --agent codex
```

使用 Claude Code 时，把 `codex` 换成 `claude`。通用目录用 `--agent agents`，自定义目录用 `--dir`。[桌面端和沙箱导入](https://emomo.timmyagentic.si/docs#install)

</details>

### 选一个图库

**云图库**有 [6 万多张素材](https://emomo.timmyagentic.si/#gallery)，含静态表情和物件贴图。[邮箱登录领取密钥](https://emomo.timmyagentic.si/account)，保存为私有文件，macOS / Linux 权限设为 `0600`。将下面的路径换成实际路径。首次安装默认使用云图库，配置密钥会保留已有的图库选择。

```sh
emomo auth configure --key-file /absolute/path/to/private-key-file
emomo doctor
emomo search "鼓掌 猫" --limit 3
```

**本地图库**支持完整 GIF。指定[已建好索引的图库](cli/MAINTENANCE.md#导入已审核资料)即可离线只读搜索，无需密钥。硬盘断开时会直接报错，不会转到云端。

```sh
emomo search "鼓掌 猫" --catalog /absolute/path/to/catalog --limit 3
```

### 看图再选

可以直接把需求发给装好 Skill 的 Agent。

> 朋友刚答辩通过。帮我找三张适合回她的表情包，要开心一点，别像在调侃。看过图再推荐一张，把原图给我，我自己发。

在终端里，搜索结果的 `data.results` 列出候选图。把 `IMAGE_ID` 换成选中的 `id`。用本地图库时，下面两条命令也要带上同一个 `--catalog`。

```sh
emomo get IMAGE_ID
emomo download IMAGE_ID --dir ./memes
```

下载结果包含绝对路径、格式、字节数和 SHA-256。搜图和下载不会替你发送消息。

## 搜图时常见的三个问题

<details>
<summary><strong>为什么“猫 过”比一整段聊天更好用？</strong></summary>

Agent 把聊天语境转成关键词。使用云图库时，搜索服务会收到这些关键词。Emomo 的 CLI 和官方搜索服务不调用模型，各组关键词需要同时命中。优先匹配原词，整组原词没有结果时再尝试同义词。分数只反映文字相关性，语气合不合适要看图判断。

</details>

<details>
<summary><strong>云图库里有哪些图？</strong></summary>

[2026 年 12 月 19 日的快照](docs/PUBLIC_RELEASE.md#production-components)有 62,001 张素材，图库独立于 CLI 更新。`emomo doctor` 可查当前选中图库的数量。云端提供静态 PNG、JPEG 和 WebP，首帧预览会在描述中标注。物件贴图默认排除，使用 `--category object_sticker` 单独查。

</details>

<details>
<summary><strong>密钥、额度和使用统计怎么处理？</strong></summary>

每个账户最多同时有三把有效密钥，共享额度。同一 IP 的搜索和下载各有一秒间隔，遇到限流按 `retryAfterSeconds` 等待。云端按账户去标识化汇总成功的搜索和原图请求，包含安装自检，统计事件不记录搜索词、URL、IP、密钥或图片 ID。CLI 无遥测，纯离线使用不计入云端统计。[访问控制](docs/ACCESS_CONTROL.md) · [隐私说明](docs/PRIVACY.md)

</details>

## 参与项目

| 模块 | 入口 |
| --- | --- |
| 使用 | [CLI 用法](cli/README.md) · [Agent 选图流程](cli/skills/emomo/SKILL.md) |
| 搜索 | [关键词排序](cli/src/keyword-search.js) · [搜索服务](deployments/cloudflare/agent-search/) · [协议定义](backend/proto/) |
| 开发 | [贡献指南](CONTRIBUTING.md) · [本地验证](docs/CLOUD_DEVELOPMENT.md) · [版本政策](docs/PUBLIC_RELEASE.md#version-policy) · [官网维护](website/README.md) |

当前产品是 CLI、Skill 和搜索服务。`backend/` 和 `frontend/` 保留旧产品源码，[原生移动端已退役](docs/MOBILE_RETIREMENT.md)。

[报告问题或建议](https://github.com/timmyagentic/emomo/issues/new/choose) · [查看更新](https://github.com/timmyagentic/emomo/releases)

## 图片权利

[MIT 许可证](LICENSE)适用于代码。图片权利归各自权利人，项目不授予图片商用许可。权利人可[提交图片 ID 申请处理](https://github.com/timmyagentic/emomo/issues/new?template=image.yml)，请勿在公开 Issue 上传身份证明或私人聊天记录。
