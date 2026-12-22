import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createReferenceApi } from "./api/reference";
import { describeFailure } from "./api/failures";
import { createHttpClient } from "./api/http";
import { readRuntimeMode } from "./api/runtime";
import type { ReferenceUploadState } from "./panels/RequirementPanel";

export function useGenerationInput(propRuntimeMode: string | null | undefined) {
  /** 从上传文件提取出的参考试卷：只随 `/api/plan` 发送，生成请求里没有这个字段。 */
  const [reference, setReference] = useState("");
  const [referenceUpload, setReferenceUpload] = useState<ReferenceUploadState>({ status: "idle" });
  /** 上传解析的序号：连着换文件时，迟到的结果不能覆盖后选的那一份。 */
  const referenceTokenRef = useRef(0);
  /**
   * 服务端当前 LLM 模式（`/healthz`）。`null` = 没读到（服务未起/网络问题）。
   * 只有确定为 `live` 才允许勾选联网，其余情况一律禁用并说明原因。
   */
  const hasPropRuntimeMode = propRuntimeMode !== undefined;
  const [localRuntimeMode, setLocalRuntimeMode] = useState<string | null>(null);
  const runtimeMode = hasPropRuntimeMode ? propRuntimeMode : localRuntimeMode;
  const referenceApi = useMemo(() => createReferenceApi(createHttpClient()), []);

  const handleReferenceFile = useCallback(
    (file: File | null): void => {
      const token = referenceTokenRef.current + 1;
      referenceTokenRef.current = token;
      if (file === null) {
        setReference("");
        setReferenceUpload({ status: "idle" });
        return;
      }
      setReference("");
      setReferenceUpload({ status: "loading", filename: file.name });
      void referenceApi.extract(file).then((outcome) => {
        if (referenceTokenRef.current !== token) return;
        if (!outcome.ok) {
          setReferenceUpload({
            status: "error",
            filename: file.name,
            message: describeFailure(outcome.failure, {
              notFound: "暂时无法读取参考卷，请稍后重试",
            }),
          });
          return;
        }
        setReference(outcome.data.text);
        setReferenceUpload({
          status: "ready",
          filename: outcome.data.filename,
          charCount: outcome.data.charCount,
          truncated: outcome.data.truncated,
          warnings: outcome.data.warnings,
        });
      });
    },
    [referenceApi],
  );

  useEffect(() => {
    if (hasPropRuntimeMode) return;
    let cancelled = false;
    void readRuntimeMode().then((mode) => {
      if (!cancelled) setLocalRuntimeMode(mode);
    });
    return () => {
      cancelled = true;
    };
  }, [hasPropRuntimeMode]);

  useEffect(() => () => { referenceTokenRef.current++; }, []);

  const webSearchDisabled = runtimeMode !== "live";
  const webSearchHint =
    runtimeMode === "live"
      ? "请先在「模型设置」填写搜索服务地址和密钥。"
      : runtimeMode === null
        ? "暂时无法确认生成方式，联网搜索不可用。"
        : runtimeMode === "mock" ? "当前为离线演示模式，联网参考不会生效。"
          : "仅选择「在线生成」时可使用联网参考。";

  return { reference, referenceUpload, handleReferenceFile, runtimeMode, webSearchDisabled, webSearchHint };
}
