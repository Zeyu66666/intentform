import { createHmac } from "node:crypto";
import { paperProfile, type GenerateOptions } from "@intentform/llm";
import { visibleTaskPattern, type FormBlueprint } from "@intentform/schema";
import { SESSION_COOKIE, verifySession } from "./auth.ts";
import { parseCookies } from "./http.ts";

type Snapshot = {
  next: number;
  completed: number;
  expires: number;
  tags: readonly string[];
  shapes: ReadonlySet<string>;
  methods: ReadonlyMap<string,number>;
};

// 仅本进程、已签名教师、同一组考点。只留标签及去数值题型的带密钥摘要。
export function createPaperHistory(secret: string, now = Date.now) {
  const entries = new Map<string, Snapshot>();
  const digest = (text: string) => createHmac("sha256",secret).update(text).digest("hex");
  const ttl = 60 * 60 * 1000;
  return (cookie: string | undefined, requirement: string, blueprint?: FormBlueprint):
    GenerateOptions["variation"] => {
    const time = now();
    let raw: string | undefined;
    try { raw = parseCookies(cookie).get(SESSION_COOKIE); }
    catch { return undefined; }
    const owner = raw && verifySession(raw,secret,Math.floor(time/1000));
    if (!owner) return undefined;
    const topics = blueprint?.knowledgePoints.map(k => k.name.trim()).sort();
    const key = digest(JSON.stringify([owner,topics?.length ? topics : requirement.trim()]));
    for (const [id,record] of entries) if (record.expires <= time) entries.delete(id);
    const current: Snapshot = entries.get(key) ?? {
      next:0, completed:-1, expires:time+ttl, tags:[], shapes:new Set(), methods:new Map(),
    };
    entries.delete(key);
    if (entries.size >= 128) entries.delete(entries.keys().next().value!);
    entries.set(key,current);
    const variant = current.next++;
    const prior = current.shapes;
    const previousMethods = current.methods;
    return {
      variant, profile:current.tags,
      similar(titles) {
        return titles.flatMap((title,i)=>{
          const method=visibleTaskPattern(title);
          if (!method) return [];
          const previous=previousMethods.get(method);
          return previous===undefined ? [] : [{number:i+1,previous,method}];
        });
      },
      finish(titles) {
        const shapes = new Set<string>();
        const methods = new Map<string,number>();
        const repeated: number[] = [];
        titles.forEach((title,i) => {
          const method=visibleTaskPattern(title);
          if (method && !methods.has(method)) methods.set(method,i+1);
          const form = title.normalize("NFKC").replace(/[$\s]/gu,"").replace(/\d+(?:\.\d+)?/gu,"#");
          if(form.length<8) return;
          const hash = digest(key+form);
          if (prior.has(hash)) repeated.push(i+1);
          shapes.add(hash);
        });
        // 同时发起的旧请求晚到时，不能覆盖较新一卷。
        if (variant > current.completed && entries.get(key) === current) {
          current.completed = variant;
          current.tags = paperProfile(titles);
          current.shapes = shapes;
          current.methods = methods;
          current.expires = now()+ttl;
        }
        return repeated;
      },
    };
  };
}
