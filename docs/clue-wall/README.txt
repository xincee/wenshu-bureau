线索墙效果图 源代码

给Codex-线索墙实现说明.md   交给 Codex 的开发说明：怎么把效果图做进文枢（分三期）。
给Codex的命令.md            怎么给 Codex 下命令：每一期可直接复制的命令。

board.html   整面墙（1920x1200）。红线由页面里的脚本按图钉位置自动画出。
detail.html  点开“运费”冲突线后的弹窗；背景用 out/board.png（整面墙的截图）。
fonts/       手写体和楷体：马善政、志莽行、霞鹜文楷，均为 OFL 开源字体，可免费商用。

查看：用 Chrome 或 Edge 直接打开 html 文件，窗口调到 1920x1200 看效果最准。
这是静态效果图，数据是写死的示例，不连文件库，还不能拖动、拉线。

关于字体：包里的三个字体只保留了效果图用到的字（为了能在钉钉里发）。正式开发请下载完整版：
  霞鹜文楷 LXGW WenKai：https://github.com/lxgw/LxgwWenKai
  马善政 Ma Shan Zheng、志莽行 Zhi Mang Xing：Google Fonts（fonts.google.com）
三个字体均采用 SIL Open Font License 1.1。对应的版权声明和许可证：
../../src/renderer/theme/fonts/OFL-MaShanZheng.txt
../../src/renderer/theme/fonts/OFL-ZhiMangXing.txt
../../src/renderer/theme/fonts/OFL-LXGWWenKai.txt
