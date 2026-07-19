# Quiz Deploy

一个轻量级在线刷题应用，包含题库前台、激活码验证和后台管理功能。项目仅依赖 Node.js 内置模块，也支持 Docker Compose 部署。

## 功能

- 在线刷题与答题进度管理
- 激活码生成、使用次数和设备绑定管理
- 管理员后台
- Docker Compose 与 1Panel 部署

## 本地运行

需要 Node.js 20 或更高版本。

PowerShell：

```powershell
$env:ADMIN_MASTER_CODE = "请设置高强度后台密码"
$env:ACTIVATION_CODE_PEPPER = "请设置足够长的随机密钥"
node server.js
```

Linux/macOS：

```bash
ADMIN_MASTER_CODE='请设置高强度后台密码' \
ACTIVATION_CODE_PEPPER='请设置足够长的随机密钥' \
node server.js
```

启动后访问：

- 前台：<http://127.0.0.1:3000/>
- 后台：<http://127.0.0.1:3000/admin>
- 健康检查：<http://127.0.0.1:3000/api/health>

运行数据保存在 `.data/codes.json`，该目录已被 Git 忽略。

## Docker Compose

```bash
cp .env.example .env
# 编辑 .env，设置 ADMIN_MASTER_CODE 和 ACTIVATION_CODE_PEPPER
docker compose up -d --build
```

默认仅监听 `127.0.0.1:3000`。公网部署时建议通过 HTTPS 反向代理访问，详细步骤见 [DEPLOY_1PANEL.md](DEPLOY_1PANEL.md)。

## 可选演示激活码

设置 `DEMO_ACTIVATION_CODE` 后可启用固定演示激活码。生产环境建议留空。

## API

- `POST /api/admin/login`
- `GET /api/admin/codes`
- `POST /api/admin/codes`
- `POST /api/admin/codes/:id/revoke`
- `POST /api/activate`
- `GET /api/health`

## License

[MIT](LICENSE)

