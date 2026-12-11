import test from "node:test";
import assert from "node:assert/strict";
import { CIRCLE_AMOY_USDC_ADDRESS } from "@repo/contracts-sdk";
import { ONE_MILLION_USDC, handleFaucetRequest } from "../../../lib/faucet.ts";

const MOCK_USDC = "0x90A66141ceA0debC115F99096E053346D3458e37";
const TEST_KEY = "0x1111111111111111111111111111111111111111111111111111111111111111";
const USER_ADDR = "0x2222222222222222222222222222222222222222";

test("handleFaucetRequest disables when unconfigured or using Circle official USDC", async () => {
  const unconfigured = await handleFaucetRequest(
    new Request("http://localhost/api/faucet", {
      method: "POST",
      body: JSON.stringify({ address: USER_ADDR }),
    }),
    { minterPrivateKey: "", usdcAddress: MOCK_USDC }
  );
  assert.deepEqual(unconfigured.body, { minted: false, configured: false });

  const prodUsdc = await handleFaucetRequest(
    new Request("http://localhost/api/faucet", {
      method: "POST",
      body: JSON.stringify({ address: USER_ADDR }),
    }),
    { minterPrivateKey: TEST_KEY, usdcAddress: CIRCLE_AMOY_USDC_ADDRESS }
  );
  assert.deepEqual(prodUsdc.body, { minted: false, configured: false });
});

test("handleFaucetRequest skips when already funded and mints 1,000,000 USDC when empty", async () => {
  const funded = await handleFaucetRequest(
    new Request("http://localhost/api/faucet", {
      method: "POST",
      body: JSON.stringify({ address: USER_ADDR }),
    }),
    {
      minterPrivateKey: TEST_KEY,
      usdcAddress: MOCK_USDC,
      readBalance: async () => 50_000n * 1_000_000n,
    }
  );
  assert.deepEqual(funded.body, {
    minted: false,
    configured: true,
    alreadyFunded: true,
  });

  let mintedAmount = 0n;
  const minted = await handleFaucetRequest(
    new Request("http://localhost/api/faucet", {
      method: "POST",
      body: JSON.stringify({ address: USER_ADDR }),
    }),
    {
      minterPrivateKey: TEST_KEY,
      usdcAddress: MOCK_USDC,
      readBalance: async () => 0n,
      mintTo: async (_to, amount) => {
        mintedAmount = amount;
        return "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      },
    }
  );
  assert.equal(minted.status, 200);
  assert.equal(minted.body.minted, true);
  assert.equal(minted.body.amountUsdc, "1000000");
  assert.equal(mintedAmount, ONE_MILLION_USDC);
});
