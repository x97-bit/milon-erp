import { describe, expect, it } from "vitest";
import { pair26DisposableMysql } from "./testSupport/pair26DisposableMysql";

const name = "milon_account_review_1216_test";
const target = (url: string) => ({ url, name });
describe("pair26 disposable MySQL preconnection safety", () => {
  it.each([
    `mysql://fixture:password@192.0.2.1:3306/${name}`,
    `mysql://fixture:password@127.0.0.1:3307/${name}`,
    "mysql://fixture:password@127.0.0.1:3306/live_data",
    `mysql://fixture:password@127.0.0.1:3306/${name}?socketPath=/tmp/mysql.sock`,
    `mysql://fixture:password@127.0.0.1:3306/${name}#unsafe`,
  ])("rejects an out-of-contract URL before connection: %s", url => {
    expect(() => pair26DisposableMysql(target(url))).toThrow();
  });
  it("rejects missing disposable ownership metadata even for loopback SQL", () => {
    expect(() => pair26DisposableMysql(target(`mysql://fixture:password@127.0.0.1:3356/${name}`))).toThrow();
  });
});
