/**
 * 跨路由运行模式读写协调器（#1）。
 *
 * 将 `/healthz`、`GET /api/settings/llm` 与 `POST /api/settings/llm` 纳入同一单调版本守卫：
 * - `POST` 提交与 `runtimeMode` 落盘解耦于 `SettingsPage` 生命周期（离页卸载仍会同步顶栏与生成页）；
 * - 任何在 `POST` 在途时发起、或执行期间有新 `POST` 发起/提交的 `GET` 响应均判定为过期快照，
 *   绝不允许晚到的旧 `GET` 覆盖更新的 `POST` 保存结果，防止运行模式倒退。
 */

import type { LlmModeName, LlmSettingsRequest, LlmSettingsResponse } from "@intentform/schema";

import type { ApiResult } from "../api/http";

export type GetLlmSettingsFn = () => Promise<ApiResult<LlmSettingsResponse>>;

export type UpdateLlmSettingsFn = (
  request: LlmSettingsRequest,
) => Promise<ApiResult<LlmSettingsResponse>>;

export type LoadLlmSettingsResult =
  | { readonly stale: false; readonly outcome: ApiResult<LlmSettingsResponse> }
  | { readonly stale: true; readonly committedSettings: LlmSettingsResponse | null };

export interface RuntimeModeCoordinatorOptions {
  readonly readHealthzMode?: () => Promise<string | null>;
  readonly getLlmSettings: GetLlmSettingsFn;
  readonly updateLlmSettings: UpdateLlmSettingsFn;
  readonly onModeCommitted: (mode: string) => void;
  /** 常驻宿主卸载判断（仅宿主卸载才跳过回调，子页面卸载不受影响）。 */
  readonly isHostAlive?: () => boolean;
}

export interface RuntimeModeCoordinator {
  readonly loadHealthz: () => Promise<string | null>;
  readonly loadSettings: () => Promise<LoadLlmSettingsResult>;
  readonly saveSettings: UpdateLlmSettingsFn;
  readonly getLatestCommittedSettings: () => LlmSettingsResponse | null;
}

/** 创建跨路由共享的运行模式读写协调器（`GET` / `POST` / `/healthz` 共用单调版本守卫）。 */
export function createRuntimeModeCoordinator(
  options: RuntimeModeCoordinatorOptions,
): RuntimeModeCoordinator {
  let saveEpoch = 0;
  let inFlightSaves = 0;
  let lastCommittedSaveSeq = 0;
  let loadSeq = 0;
  let latestCommittedSettings: LlmSettingsResponse | null = null;
  let latestSavePromise: Promise<ApiResult<LlmSettingsResponse>> | null = null;

  const isAlive = (): boolean => options.isHostAlive === undefined || options.isHostAlive();

  const loadHealthz = async (): Promise<string | null> => {
    if (options.readHealthzMode === undefined) return null;
    const startedEpoch = saveEpoch;
    const hadInFlight = inFlightSaves > 0;
    const mode = await options.readHealthzMode();
    if (
      mode !== null &&
      !hadInFlight &&
      inFlightSaves === 0 &&
      saveEpoch === startedEpoch &&
      latestCommittedSettings === null &&
      isAlive()
    ) {
      options.onModeCommitted(mode);
    }
    return mode;
  };

  const saveSettings: UpdateLlmSettingsFn = async (
    request: LlmSettingsRequest,
  ): Promise<ApiResult<LlmSettingsResponse>> => {
    saveEpoch += 1;
    const seq = saveEpoch;
    inFlightSaves += 1;

    const promise = options.updateLlmSettings(request);
    latestSavePromise = promise;

    try {
      const outcome = await promise;
      if (outcome.ok && seq >= lastCommittedSaveSeq) {
        lastCommittedSaveSeq = seq;
        latestCommittedSettings = outcome.data;
        if (isAlive()) {
          options.onModeCommitted(outcome.data.mode);
        }
      }
      return outcome;
    } finally {
      inFlightSaves -= 1;
      if (latestSavePromise === promise) {
        latestSavePromise = null;
      }
    }
  };

  const loadSettings = async (): Promise<LoadLlmSettingsResult> => {
    const startedEpoch = saveEpoch;
    const hadInFlightSave = inFlightSaves > 0;
    const pendingSaveAtStart = latestSavePromise;
    loadSeq += 1;
    const myLoadSeq = loadSeq;

    const outcome = await options.getLlmSettings();

    const becameStale =
      hadInFlightSave ||
      inFlightSaves > 0 ||
      saveEpoch !== startedEpoch ||
      myLoadSeq < loadSeq;

    if (becameStale) {
      // 若发起时或返回时仍有保存请求在途，等其收口以拿到最新已提交配置，绝不回填过期 GET 快照。
      const toAwait = latestSavePromise ?? pendingSaveAtStart;
      if (toAwait !== null) {
        await toAwait.catch(() => undefined);
      }
      if (latestCommittedSettings !== null) {
        return { stale: true, committedSettings: latestCommittedSettings };
      }
      // 在途保存最终失败且尚无已提交配置时，仅在仍是最新 load 且无新保存时回落本次 GET（含错误态，避免页面卡在 loading）。
      if (inFlightSaves === 0 && myLoadSeq === loadSeq) {
        if (outcome.ok && isAlive()) {
          options.onModeCommitted(outcome.data.mode);
        }
        return { stale: false, outcome };
      }
      return { stale: true, committedSettings: latestCommittedSettings };
    }

    if (outcome.ok) {
      if (isAlive()) {
        options.onModeCommitted(outcome.data.mode);
      }
    }
    return { stale: false, outcome };
  };

  return {
    loadHealthz,
    loadSettings,
    saveSettings,
    getLatestCommittedSettings: () => latestCommittedSettings,
  };
}

export interface RuntimeModeSaverOptions {
  readonly updateLlmSettings: UpdateLlmSettingsFn;
  readonly onModeCommitted: (mode: LlmModeName) => void;
  /** 可选存活判断（常驻外壳卸载时跳过 setState，而非 SettingsPage 卸载）。 */
  readonly isHostAlive?: () => boolean;
}

/** 保留单保存器封装以兼容独立场景，内部直接委托 `createRuntimeModeCoordinator`。 */
export function createRuntimeModeSaver(options: RuntimeModeSaverOptions): UpdateLlmSettingsFn {
  const coordinator = createRuntimeModeCoordinator({
    getLlmSettings: async () => ({
      ok: false,
      failure: { status: 0, code: null, message: "not_used" },
    }),
    updateLlmSettings: options.updateLlmSettings,
    onModeCommitted: (mode) => {
      options.onModeCommitted(mode as LlmModeName);
    },
    ...(options.isHostAlive === undefined ? {} : { isHostAlive: options.isHostAlive }),
  });
  return coordinator.saveSettings;
}
