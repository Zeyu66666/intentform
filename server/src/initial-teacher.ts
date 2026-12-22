import { hashSync } from "@node-rs/argon2";
import { loginRequestSchema } from "@intentform/schema";
import type { Db } from "./db/index.ts";
import { insertTeacher } from "./db/teachers.ts";
import type { ServerEnv } from "./env.ts";
import { newId } from "./ids.ts";

/** 只供生产启动调用。持有写锁后再判断空库，重启不会重置密码或增建教师。 */
export function ensureInitialTeacher(db: Db, env: ServerEnv): void {
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM teachers LIMIT 1").get() !== undefined) return;
    const credentials = loginRequestSchema.safeParse({
      email: env.adminEmail,
      password: env.rawEnv["INITIAL_TEACHER_PASSWORD"],
    });
    if (
      !credentials.success ||
      !/^[^\s@]+@[^\s@]+$/.test(credentials.data.email) ||
      !credentials.data.password.trim() ||
      credentials.data.password === "intentform-demo" ||
      /[\r\n]/.test(credentials.data.password)
    ) {
      throw new Error("生产空库必须设置有效的 ADMIN_EMAIL 和独立的 INITIAL_TEACHER_PASSWORD，禁止使用演示密码");
    }
    insertTeacher(db, {
      id: newId("t"),
      email: credentials.data.email,
      password_hash: hashSync(credentials.data.password, { memoryCost: env.argon2MemoryKib }),
      created_at: new Date().toISOString(),
    });
  }).immediate();
}
