# 找到那只举着「过」的猫

[Emomo](../README.md) · [English README](../README.en.md) · [CLI 文档](../cli/README.md)

这段命令把 [0.1.4 发布包](https://github.com/timmyagentic/emomo/releases/tag/v0.1.4)和官网的[鼓掌猫](https://emomo.timmyagentic.si/story/applause.jpg)、[学士帽猫](https://emomo.timmyagentic.si/story/graduate.webp)、[礼花](https://emomo.timmyagentic.si/story/celebrate.webp)下载到新的临时目录。校验文件后，它用三张图建一个本地图库，再离线搜索、查看详情、导出原图。无需账号或密钥，不改全局安装和默认图库。示例标签仅用于复现这次检索。

**Try it without an account.** This example downloads the verified CLI archive and three public demo images into a temporary directory. It builds a local catalog and searches for the cat holding 过 (“passed”). Search and export run offline. Your global install and selected catalog stay unchanged.

## macOS / Linux

需要 Node.js 22.13+、npm、curl 和 shasum。在 Bash 或 Zsh 里复制运行整段命令。

Requires Node.js 22.13+, npm, curl and shasum. Paste the whole block into Bash or Zsh.

```sh
(
  set -eu
  work=$(mktemp -d)
  cd "$work"
  archive=timmyagentic-emomo-cli-0.1.4.tgz
  release=https://github.com/timmyagentic/emomo/releases/download/v0.1.4
  curl -fsSL "$release/$archive" -o "$archive"
  echo "ca64679f0e2acaa7e64c5ef8e95002d7fc3a682b11bc1ed0d5350f3559bfca47  $archive" | shasum -a 256 -c -
  npm install --prefix . --ignore-scripts --no-audit --no-fund "./$archive"
  export PATH="$PWD/node_modules/.bin:$PATH"

  for file in applause.jpg graduate.webp celebrate.webp; do
    curl -fsS "https://emomo.timmyagentic.si/story/$file" -o "$file"
  done

  node --input-type=module <<'JS'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const images = [
  ['applause.jpg', '鼓掌的猫', '拍手', 344, 344,
    'f13f392892562d663ada8e551796facea71d4669f3ce8077d8fd65924258c40b'],
  ['graduate.webp', '戴学士帽的猫', '过', 1080, 1080,
    '6acabe9ffaf145dbe45c2aba7fabe56d75c5a7ae16dc2e5f5d01401166ccf19e'],
  ['celebrate.webp', '礼花', '', 1080, 1064,
    'e6be4cfe619d5483ee61e4721b9364af3f2f1976f2fa2718e936c66cfcaaaaec']
]
const rows = images.map(([name, description, image_text, width, height, sha256]) => ({
  id: name.split('.')[0], file_path: resolve(name), description, image_text,
  width, height, sha256, frames: 1, media_kind: 'image', category: 'usable'
}))
writeFileSync('images.json', JSON.stringify(rows))
JS

  emomo-library import images.json --dir ./catalog
  emomo search "猫 过" --catalog ./catalog --limit 3
  emomo get local-graduate --catalog ./catalog
  emomo download local-graduate --catalog ./catalog --dir ./result
  printf '→ %s/result\n' "$work"
)
```

## 看结果 · Check the result

| 命令 / Command | 预期结果 / Expected result |
| --- | --- |
| `import` | `totalMemes` = `"3"` |
| `search` | `data.results[0].id` = `local-graduate` |
| `get` | `imageText` = `过` |
| `download` | `result/local-graduate.webp` · 1080 × 1080 · 41,668 bytes |

最后一行指向结果目录，打开 WebP 就能看到原图。想比较两只猫，把示例中的搜索词换成 `猫`。只改搜索词时，后两条命令仍会导出学士帽猫。体验结束后可以移除这次生成的临时目录。

Open the WebP in the printed directory. Try `猫` (“cat”) to see both cats. The final two commands explicitly select the graduate. You can remove the temporary directory after the demo.

[图片权利说明 / Image rights](../README.en.md#image-rights) · [发布校验值 / Checksums](https://github.com/timmyagentic/emomo/releases/download/v0.1.4/SHA256SUMS.txt)
