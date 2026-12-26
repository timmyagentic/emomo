# 参与 Emomo · Contributing

[中文首页](README.md) · [English README](README.en.md) · [Issues](https://github.com/timmyagentic/emomo/issues)

欢迎用中文或英文提交问题和改进。搜索没找到合适的图时，给出一组能公开的关键词、期望结果和使用的图库。请勿上传私人图库、对话截图或访问密钥。[图片权利与下架申请](https://github.com/timmyagentic/emomo/issues/new?template=image.yml)只需公开图片 ID 和简要说明。

Chinese and English are both welcome. For search issues, share public keywords, the catalog type and what you expected to find. Keep private images, chats and credentials out of issues and commits. For [image review](https://github.com/timmyagentic/emomo/issues/new?template=image.yml), provide a public image ID and a short request.

## 从哪里改 · Where to start

| 模块 / Area | 源码 / Source | 测试 / Tests |
| --- | --- | --- |
| 命令和输出 / CLI | [cli/src](cli/src/) | [cli/test](cli/test/) |
| Agent 选图 / Skill | [SKILL.md](cli/skills/emomo/SKILL.md) | [安装验证 / Install checks](cli/test/install.test.js) |
| 关键词匹配 / Ranking | [keyword-search.js](cli/src/keyword-search.js) | [关键词用例 / Search cases](cli/test/keyword-search.test.js) |
| 云端查询 / Hosted search | [Worker](deployments/cloudflare/agent-search/) | [本地运行 / Local setup](docs/CLOUD_DEVELOPMENT.md) |

## 本地验证 · Local checks

在干净的检出目录使用 Node.js 22.13+ 和 npm。无需云账号或私有图库。只改文档时，核对链接、命令和渲染效果即可。

Use Node.js 22.13+ and npm in a clean checkout. The following checks use local fixtures and require no cloud account. For docs, check links, commands and rendering.

```sh
node scripts/dev.mjs bootstrap agent
node scripts/dev.mjs check agent
```

搜索行为有变化时，请用测试说明哪些结果应当命中或排除。修改协议或保留的旧组件时，按[开发指南](docs/CLOUD_DEVELOPMENT.md)运行 `full` 检查。

Add a focused case for a ranking change, including expected matches or exclusions. For shared schemas or legacy components, see the [full checks](docs/CLOUD_DEVELOPMENT.md).

## 提交改动 · Pull requests

从最新的 `main` 建分支，一个 PR 解决一个问题。采用简短的 Conventional Commits 标题，附上验证结果和脱敏的示例。发布和部署另行处理。

Branch from the latest `main`. Keep each PR focused, use a short Conventional Commits subject and include the checks you ran and a redacted example. Distinguish local fixture results from live service checks. See [repository guidelines](AGENTS.md) for details.
