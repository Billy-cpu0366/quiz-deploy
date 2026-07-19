# 1Panel 上线步骤

## 1. 上传项目

把本目录上传到服务器，例如：

```bash
/opt/quiz-deploy
```

需要包含这些文件：

- `server.js`
- `index.html`
- `admin.html`
- `app.js`
- `admin.js`
- `style.css`
- `admin.css`
- `question-bank.js`
- `images/`
- `Dockerfile`
- `docker-compose.yml`

## 2. 创建环境变量

在项目目录创建 `.env`：

```bash
HOST_BIND=127.0.0.1
HOST_PORT=3000
ADMIN_MASTER_CODE=换成你的后台主密码
ACTIVATION_CODE_PEPPER=换成一串足够长的随机密钥
```

`ADMIN_MASTER_CODE` 是后台登录密码。

`ACTIVATION_CODE_PEPPER` 会参与激活码哈希。正式上线后保持固定，改动后旧激活码会失效。

## 3. 在 1Panel 创建编排

进入 1Panel：

1. 打开 `容器`
2. 进入 `编排`
3. 新建编排
4. 选择项目目录里的 `docker-compose.yml`
5. 启动编排

启动后容器名是 `quiz-app`，内部端口是 `3000`，服务器本机监听地址默认是 `127.0.0.1:3000`。

## 4. 创建网站反向代理

进入 1Panel：

1. 打开 `网站`
2. 新建网站
3. 选择 `反向代理`
4. 主域名填你的域名
5. 代理地址填：

```text
http://127.0.0.1:3000
```

## 5. 绑定 HTTPS 证书

进入这个网站的 SSL 设置：

1. 选择你已经申请好的证书
2. 开启 HTTPS
3. 开启 HTTP 自动跳转 HTTPS

## 6. 验证

访问：

```text
https://你的域名/
https://你的域名/admin
```

后台登录用 `.env` 里的 `ADMIN_MASTER_CODE`。

## 7. 常用维护

查看容器日志：

```bash
docker logs -f quiz-app
```

重启：

```bash
docker restart quiz-app
```

更新代码后重新构建：

```bash
docker compose up -d --build
```
