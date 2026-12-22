import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * 开发期把 `/api/*` 反代到本地 server（默认 8787），前端代码里因此永远写相对路径 `/api`。
 * 生产构建不依赖这个代理：那时前后端同源由部署层决定（I9）。
 * `VITE_DEV_PROXY_TARGET` 只影响 dev server，不进产物。
 */
const proxyTarget = process.env["VITE_DEV_PROXY_TARGET"] ?? "http://127.0.0.1:8787";

/**
 * Windows 上编辑器/工具的**原子写**会先建 `.name.tsx.<pid>.<rand>.tmpdir/` 再把文件塞进去，
 * 落盘瞬间再 rename 覆盖。chokidar 在 rename 与 tmpdir 删除之间抢到 `EBUSY`/`ENOENT` 时，
 * Vite 的 watcher 会把错误直接抛到进程上，dev server 直接退出（页面白屏，且日志只是一行 EBUSY）。
 * 这些临时目录永远不是源码，忽略掉最省事：
 * - `**\/.*.tmpdir/**`：原子写的目录
 * - `**\/*.tmp`、`**\/*.swp`、`**\/*~`：残留交换/备份文件
 * 两者都是"新增忽略项"，不影响正常源码监听。
 */
const WATCH_IGNORED = ["**/.*.tmpdir/**", "**/*.tmp", "**/*.swp", "**/*~"] as const;

/**
 * 浏览器地址栏的导航请求带 `Accept: text/html,...`；`fetch()` 默认发通配的 Accept。
 * 同一个 `/f/:slug` 因此有两种形态，靠这个判据分流（与服务端同路径双形态的规则一致）。
 */
function acceptsHtml(accept: string | string[] | undefined): boolean {
  const value = Array.isArray(accept) ? accept.join(",") : (accept ?? "");
  return value.includes("text/html");
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    watch: {
      ignored: [...WATCH_IGNORED],
    },
    proxy: {
      "/api": { target: proxyTarget, changeOrigin: false },
      // 生成页要读服务端当前 llmMode（联网参考开关只在 live 可用）。
      // `/healthz` 是公开只读接口，不带 cookie、不涉密钥。
      "/healthz": { target: proxyTarget, changeOrigin: false },
      // 学生页 JSON 也在 `/f/:slug` 上（双形态：JSON 与 document 同路径）。
      // 浏览器直接打开 `/f/abc` 时 `Accept` 含 `text/html`，那是**页面导航**，
      // 必须由 dev server 自己吐 index.html（交给前端路由），不能反代到服务端；
      // 只有 JSON 请求（`Accept: application/json` / `*/*`）才走代理。
      "/f": {
        target: proxyTarget,
        changeOrigin: false,
        bypass: (req) => (acceptsHtml(req.headers["accept"]) ? "/index.html" : undefined),
      },
    },
  },
  build: {
    outDir: "dist",
    // 生产包不附源码映射。排查问题时可用构建命令的 --sourcemap 开关。
    sourcemap: false,
    target: "es2022",
    // Keep tiny KaTeX woff2 fonts as external static files rather than data: URIs
    // so production pages strictly satisfy `font-src 'self'` CSP with 0 violations.
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        // KaTeX carries the full math font/rendering table. Keep it in a
        // named shared chunk so the application entry remains reviewably
        // small without changing the synchronous rendering contract.
        manualChunks: {
          katex: ["katex"],
        },
      },
    },
  },
});
