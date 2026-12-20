import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import supportHandler from "../website/api/account-support.mjs";
import exportHandler from "../website/api/account-export.mjs";
import deleteHandler from "../website/api/account-delete.mjs";

function responseRecorder() {
  return {
    headers: {}, statusCode: 200, payload: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; }
  };
}

test("account endpoints reject unsupported methods", async () => {
  for (const [handler, method] of [[supportHandler, "GET"], [exportHandler, "POST"], [deleteHandler, "GET"]]) {
    const response = responseRecorder();
    await handler({ method, headers: {} }, response);
    assert.equal(response.statusCode, 405);
  }
});

test("account endpoints require authentication", async () => {
  for (const [handler, request] of [
    [supportHandler, { method: "POST", headers: {}, body: { category: "account", message: "A valid support message" } }],
    [exportHandler, { method: "GET", headers: {} }],
    [deleteHandler, { method: "POST", headers: {}, body: { confirmation: "DELETE" } }]
  ]) {
    const response = responseRecorder();
    await handler(request, response);
    assert.equal(response.statusCode, 401);
  }
});

test("all account-center DOM ids are unique", () => {
  const html = fs.readFileSync(new URL("../website/account.html", import.meta.url), "utf8");
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test("account page uses the shared design and the new account script, not the retired ones", () => {
  const html = fs.readFileSync(new URL("../website/account.html", import.meta.url), "utf8");
  assert.match(html, /\/assets\/account-client\.js/);
  assert.match(html, /\/assets\/tsl\/account\.js/);
  assert.doesNotMatch(html, /account-page\.js|account-center\.(js|css)|account\.css/);
});

test("every element the account script looks up exists on the page", () => {
  const html = fs.readFileSync(new URL("../website/account.html", import.meta.url), "utf8");
  const script = fs.readFileSync(new URL("../website/assets/tsl/account.js", import.meta.url), "utf8");
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]));
  const used = [...new Set([...script.matchAll(/\$\('([^']+)'\)/g)].map(match => match[1]))];
  assert.ok(used.length > 40);
  for (const id of used) assert.ok(ids.has(id), `account.js uses #${id}, which is missing from account.html`);
});

test("support topics on the page are the ones the server accepts", () => {
  const html = fs.readFileSync(new URL("../website/account.html", import.meta.url), "utf8");
  const api = fs.readFileSync(new URL("../website/api/account-support.mjs", import.meta.url), "utf8");
  const allowed = new Set(api.match(/CATEGORIES = new Set\(\[([^\]]+)\]/)[1].match(/"([a-z]+)"/g).map(value => value.slice(1, -1)));
  const select = html.match(/<select class="tsl-select" id="supportCategory">([\s\S]*?)<\/select>/)[1];
  for (const [, value] of select.matchAll(/value="([^"]+)"/g)) assert.ok(allowed.has(value), value);
});

test("plans and prices on the account page match the home page", () => {
  const account = fs.readFileSync(new URL("../website/account.html", import.meta.url), "utf8");
  const home = fs.readFileSync(new URL("../website/index.html", import.meta.url), "utf8");
  for (const [plan, price] of [["weekly", "$5"], ["monthly", "$15"], ["annual", "$99"]]) {
    assert.match(account, new RegExp(`data-plan-card="${plan}">[\\s\\S]*?\\${price}<`));
    assert.match(account, new RegExp(`data-checkout="${plan}"`));
    assert.match(home, new RegExp(`plan=${plan}" data-pricing-plan="${plan}"`));
  }
  assert.match(account, /Save \$81/);
});
