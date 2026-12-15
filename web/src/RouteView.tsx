/**
 * 路由入口：登录壳 + 页面分派。
 *
 * 教师端页面（生成 / 看板 / 编辑 / 打印）统一先过 `/api/auth/me`：
 * - 未登录：直接显示登录页，并把当前地址作为登录后的去向；
 * - 已登录：顶栏 + 页面内容；
 * - 学生收集页 `/f/:slug` 与登录页不走这层，学生匿名可填。
 */

import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { TeacherIdentity } from "@intentform/schema";

import { createHttpClient } from "./api/http";
import { readRuntimeMode } from "./api/runtime";
import { createTeacherApi } from "./api/teacher";
import { LoginPage } from "./auth/LoginPage";
import { Link } from "./Link";
import { createRuntimeModeCoordinator } from "./settings/runtime-sync";
import { LOGIN_PATH, parseRoute, routeToPath } from "./router";
import { AppHeader } from "./shell/AppHeader";
import { ThemeToggle } from "./theme/ThemeToggle";
import { useRoutePath, navigate } from "./useRoute";

// 按页面加载。学生填写问卷时不需要教师编辑器、绘图工具或 Word 导出代码。
const App = lazy(() => import("./App").then(module => ({ default: module.App })));
const DashboardPage = lazy(() => import("./dashboard/DashboardPage").then(module => ({ default: module.DashboardPage })));
const EditorPage = lazy(() => import("./edit/EditorPage").then(module => ({ default: module.EditorPage })));
const StudentPage = lazy(() => import("./fill/StudentPage").then(module => ({ default: module.StudentPage })));
const PrintPage = lazy(() => import("./print/PrintPage").then(module => ({ default: module.PrintPage })));
const SettingsPage = lazy(() => import("./settings/SettingsPage").then(module => ({ default: module.SettingsPage })));

class PageBoundary extends Component<{ readonly children: JSX.Element }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: true } {
    return { failed: true };
  }

  override render(): JSX.Element {
    if (!this.state.failed) {
      const fallback = <p className="mx-auto w-full max-w-6xl p-3 text-sm text-muted" role="status">正在打开页面…</p>;
      return <Suspense fallback={fallback}>{this.props.children}</Suspense>;
    }
    return (
      <main className="mx-auto max-w-2xl p-4" role="alert">
        <p>页面未能打开，请检查网络后重新加载。</p>
        <button type="button" className="rounded-md bg-accent px-3 py-2 text-white" onClick={() => window.location.reload()}>
          重新加载
        </button>
      </main>
    );
  }
}

type AuthState =
  | { readonly status: "loading" }
  | { readonly status: "anonymous" }
  | { readonly status: "authed"; readonly teacher: TeacherIdentity };

export function RouteView(): JSX.Element {
  const pathname = useRoutePath();
  const route = parseRoute(pathname);
  const student = route.name === "fill";
  const api = useMemo(() => createTeacherApi(createHttpClient()), []);
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });
  const [loggingOut, setLoggingOut] = useState(false);
  const [runtimeMode, setRuntimeMode] = useState<string | null>(null);
  const hostAliveRef = useRef(true);

  useEffect(() => {
    hostAliveRef.current = true;
    return () => {
      hostAliveRef.current = false;
    };
  }, []);

  const handleRuntimeModeChange = useCallback((mode: string): void => {
    setRuntimeMode(mode);
  }, []);

  const runtimeCoordinator = useMemo(
    () =>
      createRuntimeModeCoordinator({
        readHealthzMode: readRuntimeMode,
        getLlmSettings: api.getLlmSettings,
        updateLlmSettings: api.updateLlmSettings,
        onModeCommitted: handleRuntimeModeChange,
        isHostAlive: () => hostAliveRef.current,
      }),
    [api, handleRuntimeModeChange],
  );

  useEffect(() => {
    if (!student) void runtimeCoordinator.loadHealthz();
  }, [runtimeCoordinator, student]);

  useEffect(() => {
    if (student) return;
    let cancelled = false;
    void api.me().then((outcome) => {
      if (cancelled) return;
      setAuth(outcome.ok ? { status: "authed", teacher: outcome.data.teacher } : { status: "anonymous" });
    });
    return () => {
      cancelled = true;
    };
  }, [api, student]);

  const logout = (): void => {
    if (loggingOut) return;
    setLoggingOut(true);
    void api.logout().finally(() => {
      setLoggingOut(false);
      setAuth({ status: "anonymous" });
      navigate(LOGIN_PATH);
    });
  };

  if (route.name === "fill") {
    return <PageBoundary key={route.slug}><StudentPage slug={route.slug} /></PageBoundary>;
  }

  if (route.name === "notFound") {
    return (
      <PageShell>
        <NotFound />
      </PageShell>
    );
  }

  if (auth.status === "loading") {
    return (
      <PageShell>
        <p className="mx-auto w-full max-w-6xl px-2 py-3 text-sm text-muted">正在确认登录状态…</p>
      </PageShell>
    );
  }

  if (auth.status === "anonymous") {
    if (route.name === "login") {
      return (
        <PageShell>
          <LoginPage onLoggedIn={(teacher) => setAuth({ status: "authed", teacher })} />
        </PageShell>
      );
    }
    return (
      <PageShell>
        <LoginPage
          next={pathname}
          onLoggedIn={(teacher) => {
            setAuth({ status: "authed", teacher });
          }}
        />
      </PageShell>
    );
  }

  const teacher = auth.teacher;
  // 桌面分栏滚动。手机让整页自然增长，避免多层滚动框把触控画布裁成窄条。
  const fillsViewport = route.name === "edit";
  return (
    <div className={`flex flex-col ${fillsViewport ? "min-h-dvh lg:h-dvh lg:min-h-0" : "min-h-screen"}`}>
      <AppHeader
        teacher={teacher}
        pathname={pathname}
        busy={loggingOut}
        onLogout={logout}
        runtimeMode={runtimeMode}
      />
      {route.name === "login" ? (
        <main className="mx-auto w-full max-w-6xl px-2 py-3">
          <p className="m-0 text-sm text-muted">
            已登录为 {teacher.email}。
            <Link href="/" className="ml-1 text-accent underline">
              去生成表单
            </Link>
          </p>
        </main>
      ) : (
        <PageBoundary key={route.name}>
          <div className={fillsViewport ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1"}>
            {route.name === "generate" ? <App runtimeMode={runtimeMode} /> : null}
            {route.name === "dashboard" ? <DashboardPage formId={route.formId} /> : null}
            {route.name === "edit" ? <EditorPage key={route.formId} formId={route.formId} /> : null}
            {route.name === "print" ? <PrintPage key={route.formId} formId={route.formId} /> : null}
            {route.name === "settings" ? (
              <SettingsPage
                onRuntimeModeChange={handleRuntimeModeChange}
                onLoadLlmSettings={runtimeCoordinator.loadSettings}
                onSaveLlmSettings={runtimeCoordinator.saveSettings}
              />
            ) : null}
          </div>
        </PageBoundary>
      )}
    </div>
  );
}

function PageShell({ children }: { readonly children: JSX.Element }): JSX.Element {
  return (
    <>
      <ThemeToggle />
      {children}
    </>
  );
}

function NotFound(): JSX.Element {
  return (
    <main className="mx-auto w-full max-w-2xl px-2 py-3">
      <h1 className="m-0 text-lg font-semibold text-ink">页面不存在</h1>
      <p className="m-0 mt-1 text-sm text-muted">请检查链接是否完整。</p>
      <p className="m-0 mt-2 text-sm">
        <Link href={routeToPath({ name: "generate" })} className="text-accent underline">
          回到生成页
        </Link>
      </p>
    </main>
  );
}
