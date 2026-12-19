# dayGLANCE Next 0.5.5

基于 Electron、Android WebView、TypeScript、React 与 SQLite 的本地优先日程工具。支持待办、固定安排、周课表、截图识别和双端同步。

## 构建与测试

在 Windows 使用 Node.js 24、Python 3 和 Pillow，运行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build`。桌面开发使用 `npm start`，安装包使用 `npm run package:win`。Android 另需 JDK 17、Android SDK 34 和 Build Tools 34.0.0，使用 `npm run package:android`。签名材料由构建者自行保管。

## 使用说明

- 系统可以按聊天消息上方的时间戳推算发送日，旧截图可指定消息参考日期。仅写“下周”时显示周范围，匹配课表后可选时段。候选需确认才保存。
- 模型识别需要自行配置支持图像输入的服务。图片只在主动请求识别时交给该服务。
- 源码分发使用占位域名 `webdav.example.invalid`。如需启用云同步，在 apps/desktop/main.mjs、apps/android/Main.java 和 packages/ui/Transfer.tsx 配置自有 HTTPS WebDAV 地址。server/ 仅供本地测试。
- 源码包不包含私人记录、安装包、签名密钥或开发交接资料。许可见 LICENSE 和 THIRD_PARTY_NOTICES.md。
