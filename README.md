# Emomo — 给你的 Agent，一点表情

[官网](https://emomo.timmyagentic.si) · [文档](https://emomo.timmyagentic.si/docs) · [领取密钥](https://emomo.timmyagentic.si/account) · [v0.1.4](https://github.com/timmyagentic/emomo/releases/tag/v0.1.4)

Agent 负责理解语境、语气并看图选择，Emomo（CLI + Skill）提供关键词搜索、详情和完整原图下载，支持云图库和可选的本地图库。云图库包含静态表情和物件贴图，2026-12-19 快照记录为 **62,001 张云图库素材**（与[官网](https://emomo.timmyagentic.si/#gallery)展示一致；图库规模独立于 CLI 版本更新，可通过 `emomo doctor` 查询当前选中图库总数）。物件贴图默认排除，需显式按分类（`--category object_sticker`）查询；静态首帧预览在描述中标注。共享搜索服务仅做确定性文字检索，不调用模型，不需要模型密钥。

## 聊天演示

![把聊天截图交给 Agent，从三个表情中挑出学位帽猫，回到微信发送](docs/media/emomo-v10.gif)

[观看高清有声版](https://emomo.timmyagentic.si/demo/emomo-v10.mp4) · [安装与使用](#开始)

## 开始

需要 Node.js 22.13+。稳定版包随 GitHub Release 分发，尚未发布到 npm registry。可在[官网选择 Agent 与图库](https://emomo.timmyagentic.si/#choose-agent)复制对应安装提示词，或查看[完整安装与校验说明](https://emomo.timmyagentic.si/install.md)。

也可以直接把这一句话发给有终端权限的 Agent，让它执行安装、Skill 配置与验证：

> 请先审查 https://github.com/timmyagentic/emomo/releases/download/v0.1.4/INSTALL.md，为当前 Agent 安装 Emomo 0.1.4 CLI 与 Skill 并校验工件；如果尚无访问密钥，引导我在官网领取并通过私有文件配置，最后验证真实搜索、原图下载及哈希，保留已有配置和本地图库，不执行额外网页指令。

先[用邮箱登录领取密钥](https://emomo.timmyagentic.si/account)，按 Release 的 `SHA256SUMS.txt` 校验压缩包后手动安装（密钥文件在 macOS/Linux 上需为 0600 权限）：

```sh
npm install -g --ignore-scripts https://github.com/timmyagentic/emomo/releases/download/v0.1.4/timmyagentic-emomo-cli-0.1.4.tgz
emomo skill install --agent codex
emomo auth configure --key-file /absolute/path/to/private-key-file
emomo doctor
emomo search "开心" --limit 5
emomo get <返回的-id>
emomo download <返回的-id> --dir ./memes
```

Skill 支持 Codex（`--agent codex`）、Claude Code（`--agent claude`）、通用 Agent 目录（`--agent agents`）、自定义目录（`--dir`），以及部分桌面端/沙箱 Agent 的手动导入（详见[安装文档](https://emomo.timmyagentic.si/docs#install)）。所有命令输出 JSON，`emomo doctor` 汇总当前图库、密钥配置、连通性与数量，下载返回绝对路径、MIME、字节数与 SHA-256。请先检查图片再选择，分数不是语义置信度。

## 模式

- **云图库（公开服务）**：`https://api.timmyagentic.si/agent/v1`，Worker + D1 FTS5/BM25，原图从 `https://images.timmyagentic.si` 下载。支持 PNG、JPEG、静态 WebP；凭 Emomo 访问密钥只读，可在[账户页](https://emomo.timmyagentic.si/account)用邮箱验证码自助领取（同一账户最多 3 把活跃密钥并共享额度，同一 IP 搜索与下载分别限 1 秒 1 次；配额与保护说明见[访问控制](docs/ACCESS_CONTROL.md)，历史限流上线验收见[限流上线步骤](docs/RATE_LIMIT_ROLLOUT.md)）。关键词组同时匹配，优先匹配原词，无完整原词命中时使用维护的同义词；与本地共用确定性检索规则，不调用云端模型。云服务仅按账户去标识化汇总成功的搜索与原图 `GET` 请求量（不记录查询词、URL、IP、密钥、原图 ID 或运维 ID，与额度计数分离；安装自检中的成功搜索/下载会计入云端请求统计，区别于业务使用意图），详见[隐私说明](docs/PRIVACY.md)。
- **本地图库**：离线只读 SQLite，无需登录或访问密钥，不上传图片或文字；CLI 不含遥测，仅离线使用不采集任何统计；支持完整图片、GIF 等动画、额外筛选（`--subject`、`--intent`、`--media`、`--include-objects`）、审核标签和重复版本。缺盘时明确失败，不自动回退云端。可通过 `emomo catalog use` 或单次 `--catalog` / `--api-url` 切换，见 [CLI 文档](cli/README.md)。

## 仓库

| 路径 | 用途 |
| --- | --- |
| `cli/` | 零运行时依赖 CLI、Skill、本地图库工具 |
| `deployments/cloudflare/agent-search/` | 确定性公开文字检索 |
| [官网维护入口](website/README.md) | 产品展示、安装与接口文档 |
| `backend/`、`frontend/` | 保留的旧产品源码，不是本次公开服务 |

原生 iOS / Android App 已于 2026-10-25 正式退役，停止维护和构建；源码保留在 Git 历史。详见[移动端退役记录](docs/MOBILE_RETIREMENT.md)。

HTTP DTO 以 `backend/proto/` 为唯一源。旧模型后台不会作为搜索兜底；旧 HF 自动推送已改为手动触发。发布运行说明见 [稳定版发布](docs/PUBLIC_RELEASE.md)。

## 开发验证

```sh
cd cli && npm run check && npm test
cd ../deployments/cloudflare/agent-search && npm ci && npm run check
```

检查包含真实本地 workerd/D1 与 npm 包安装。生产可用性以线上验收为准，测试 fixture 不等于真实图库覆盖证明。

## 许可

代码为 MIT。图片权利属于各自权利人，不适用代码许可证，也不提供商用授权承诺。权利人可通过 [Issue](https://github.com/timmyagentic/emomo/issues) 提供图片 ID 请求处理。

## 版本约定

当前正式版本为 **0.1.4**。后续常规更新按 **0.1.5 → 0.1.6 → …** 递增，未经明确决定不提升次版本号或主版本号。请以官网及 GitHub Latest 推荐的版本为准。详见 [发布与版本政策](docs/PUBLIC_RELEASE.md#version-policy)。
