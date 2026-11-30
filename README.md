# Ozon 商品工作台

用 1688 商品链接和 SKU 准备 Ozon 俄罗斯站上架素材。交付包含 8 张独立的 3:4 商品图、富内容、俄语标题和简介、搜索关键词和标签、可移动图层的 PSD 和 ZIP。

## 网页编辑 PSD

[打开在线 PSD 编辑器](https://tgaofei.github.io/ozon-workbench/#psd-editor)。在浏览器里选择自己的 PSD，移动图层、切换显隐、修改简单文本，再导出 PSD。编辑在当前浏览器完成。

## Windows 完整工作台

1. [下载 Windows ZIP](docs/ozon-workbench-windows.zip) 并解压到你有写入权限的目录。
2. 安装 [Python 3.10 或更新版本](https://www.python.org/downloads/windows/)，双击 `Start-Ozon-Workbench.cmd`。浏览器会打开本机页面。
3. 粘贴 1688 链接，输入或选择需要的 SKU，点击「开始取材」。公开页无法提供原图时，使用你自己的遨虾商品详情授权。
4. 为自动生成安装 [Codex CLI](https://developers.openai.com/codex/cli)，使用自己的账号登录。安装 [Node.js](https://nodejs.org/) 可使用附带的分层 PSD 写入器。选好规格后点击「生成整套素材」。也可以复制生成指令到已有的 Codex 对话继续。

各款成品保存在解压目录下的 `Ozon商品图`，同货号原图缓存保存在 `1688-sources`。

## 使用自己的 1688 授权

在[遨虾密钥管理](https://www.alphashop.cn/seller-center/apikey-management)获取有商品详情读取权限的 Access Key 和 Secret Key。打开解压目录的终端，运行下面的命令，再在本机窗口录入。凭据保存在当前 Windows 用户的凭据管理器。

```powershell
py -3 -B -X utf8 .\ozon-ru-listing-kit\scripts\alphashop_credentials.py --setup
```

若系统安装了 `python` 而没有 `py`，用 `python` 替换命令开头的 `py -3`。

## 仓库文件

[`docs/`](docs) 中有在线 PSD 编辑器和 Windows ZIP。ZIP 内提供完整的工作台源码、取材和制作技能、启动器及第三方许可。
