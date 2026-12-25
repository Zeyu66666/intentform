import { describe, expect, it } from "vitest";
import { openDatabase } from "./db/index.ts";
import { ensureInitialTeacher } from "./initial-teacher.ts";
import { DEMO_TEACHER_PASSWORD, seedDemoData } from "./seed.ts";
import { call, createTestEnv, startTestServer, TEST_PASSWORD } from "./testing/harness.ts";

const admin = createTestEnv({
  ADMIN_EMAIL: "First@Example.com",
  INITIAL_TEACHER_PASSWORD: TEST_PASSWORD,
  NODE_ENV: "production",
});

describe("生产空库首次启动", () => {
  it("缺配置、无效邮箱、公开演示密码都不能初始化", () => {
    const db = openDatabase(":memory:");
    try {
      for (const overrides of [
        {}, { ADMIN_EMAIL: "broken", INITIAL_TEACHER_PASSWORD: TEST_PASSWORD },
        { ADMIN_EMAIL: admin.adminEmail, INITIAL_TEACHER_PASSWORD: DEMO_TEACHER_PASSWORD },
        { ADMIN_EMAIL: admin.adminEmail, INITIAL_TEACHER_PASSWORD: "short" },
      ]) {
        expect(() => ensureInitialTeacher(db, createTestEnv(overrides))).toThrow("ADMIN_EMAIL");
      }
      expect(db.prepare("SELECT * FROM teachers").all()).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it("只创建一次，撤下密码或更改配置不会重置账号", async () => {
    const app = await startTestServer(admin);
    try {
      ensureInitialTeacher(app.db, admin);
      ensureInitialTeacher(app.db, createTestEnv());
      ensureInitialTeacher(app.db, createTestEnv({
        ADMIN_EMAIL: "another@example.com",
        INITIAL_TEACHER_PASSWORD: "other-password",
      }));
      expect(app.db.prepare("SELECT email FROM teachers").all()).toEqual([{ email: admin.adminEmail }]);
      const result = await call(app, "POST", "/api/auth/login", {
        body: { email: admin.adminEmail, password: TEST_PASSWORD },
      });
      expect(result.status).toBe(200);
      expect(result.text).not.toContain(TEST_PASSWORD);
    } finally {
      await app.close();
    }
  });

  it("已有库的教师、版本和答卷不变", () => {
    const db = openDatabase(":memory:");
    try {
      seedDemoData(db, { argon2MemoryKib: 8192 });
      const before = db.serialize();
      ensureInitialTeacher(db, admin);
      expect(db.serialize().equals(before)).toBe(true);
    } finally {
      db.close();
    }
  });
});
