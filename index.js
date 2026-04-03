const express    = require('express');
const cors       = require('cors');
const { generateTxId } = require('./utils');
const intasend   = require('./intasend');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
// Temporary debug — remove before going public
app.get('/debug/env', (req, res) => {
  res.json({
    hasSecretKey:  !!process.env.INTASEND_SECRET_KEY,
    hasPublicKey:  !!process.env.INTASEND_PUBLIC_KEY,
    baseUrl:       process.env.INTASEND_BASE_URL,
    secretKeyStart: process.env.INTASEND_SECRET_KEY?.slice(0, 10) + '...',
  });
});

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ status: 'FlowPay backend running ✓', version: '1.0.0' });
});

// ─── Create wallet when user registers ───────────────────────────────────────
app.post('/wallet/create', async (req, res) => {
  try {
    const { userId, userName } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });

    const wallet = await intasend.createUserWallet(userId, userName);
    console.log('Full wallet object:', JSON.stringify(wallet));

    const walletId = 
      wallet.wallet_id  ??
      wallet.id         ??
      wallet.walletId   ??
      wallet.wallet?.id ??
      null; // handle different possible keys

    console.log('Extracted wallet ID:', walletId);

    res.json({ success: true, wallet_id: walletId, wallet });
  } catch (err) {
    console.error('Create wallet error:', err.response?.data ?? err.message);
    res.status(500).json({ success: false, message: err.response?.data?.detail ?? 'Failed to create wallet' });
  }
});

// ─── Get wallet balance ───────────────────────────────────────────────────────
app.get('/wallet/:walletId/balance', async (req, res) => {
  try {
    const wallet = await intasend.getWalletBalance(req.params.walletId);
    res.json({ success: true, balance: wallet.available_balance, wallet });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to get balance' });
  }
});

// ─── STK Push into user's wallet ─────────────────────────────────────────────
app.post('/wallet/topup', async (req, res) => {
  try {
    const { walletId, phone, amount, firstName, lastName, email } = req.body;
    if (!walletId || !phone || !amount) {
      return res.status(400).json({ error: 'walletId, phone, and amount required' });
    }

    const apiRef   = generateTxId();
    const response = await intasend.stkPushToWallet(walletId, phone, amount, firstName, lastName, email, apiRef);
    const invoiceId = response.invoice?.invoice_id ?? response.invoice?.id ?? response?.id;

    res.json({ success: true, invoice_id: invoiceId, api_ref: apiRef, data: response });
  } catch (err) {
    console.error('Top up error:', err.response?.data ?? err.message);
    res.status(500).json({ success: false, message: err.response?.data?.detail ?? 'Top up failed' });
  }
});

// ─── Check STK Push status ────────────────────────────────────────────────────
app.post('/wallet/topup/status', async (req, res) => {
  try {
    const { invoiceId } = req.body;
    const data   = await intasend.checkStkStatus(invoiceId);
    const state  = data.invoice?.state ?? '';
    res.json({ success: true, paid: state === 'COMPLETE', status: state, data });
  } catch (err) {
    res.status(500).json({ success: false, paid: false, status: 'UNKNOWN' });
  }
});

// ─── Send to M-Pesa from user wallet ──────────────────────────────────────────
app.post('/wallet/send/mpesa', async (req, res) => {
  try {
    const { walletId, recipientPhone, amountKES, recipientName, note } = req.body;
    if (!walletId || !recipientPhone || !amountKES) {
      return res.status(400).json({ error: 'walletId, recipientPhone, amountKES required' });
    }

    const result = await intasend.sendFromWallet(walletId, recipientPhone, amountKES, recipientName, note);
    res.json({ success: true, reference: result.tracking_id, fee: result.fee, data: result.data });
  } catch (err) {
    console.error('Send M-Pesa error:', err.response?.data ?? err.message);
    res.status(500).json({ success: false, message: err.response?.data?.detail ?? 'Transfer failed' });
  }
});

// ─── FlowPay to FlowPay internal transfer ─────────────────────────────────────
app.post('/wallet/send/flowpay', async (req, res) => {
  try {
    const { fromWalletId, toWalletId, amountKES, note } = req.body;
    if (!fromWalletId || !toWalletId || !amountKES) {
      return res.status(400).json({ error: 'fromWalletId, toWalletId, amountKES required' });
    }

    const result = await intasend.internalTransfer(fromWalletId, toWalletId, amountKES, note ?? 'FlowPay Transfer');
    res.json({ success: true, reference: generateTxId(), data: result });
  } catch (err) {
    console.error('Internal transfer error:', err.response?.data ?? err.message);
    res.status(500).json({ success: false, message: err.response?.data?.detail ?? 'Transfer failed' });
  }
});

// ─── Pay Bill from user wallet ────────────────────────────────────────────────
app.post('/wallet/pay/bill', async (req, res) => {
  try {
    const { walletId, billNumber, accountNumber, amountKES, businessName } = req.body;
    if (!walletId || !billNumber || !amountKES) {
      return res.status(400).json({ error: 'walletId, billNumber, amountKES required' });
    }

    const result = await intasend.payBillFromWallet(walletId, billNumber, accountNumber, amountKES, businessName);
    res.json({ success: true, reference: result.tracking_id, fee: result.fee, data: result.data });
  } catch (err) {
    console.error('Pay bill error:', err.response?.data ?? err.message);
    res.status(500).json({ success: false, message: err.response?.data?.detail ?? 'Payment failed' });
  }
});

// ─── Pay Till from user wallet ────────────────────────────────────────────────
app.post('/wallet/pay/till', async (req, res) => {
  try {
    const { walletId, tillNumber, amountKES, businessName } = req.body;
    if (!walletId || !tillNumber || !amountKES) {
      return res.status(400).json({ error: 'walletId, tillNumber, amountKES required' });
    }

    const result = await intasend.payTillFromWallet(walletId, tillNumber, amountKES, businessName);
    res.json({ success: true, reference: result.tracking_id, fee: result.fee, data: result.data });
  } catch (err) {
    console.error('Pay till error:', err.response?.data ?? err.message);
    res.status(500).json({ success: false, message: err.response?.data?.detail ?? 'Payment failed' });
  }
});

// ─── IntaSend webhook ─────────────────────────────────────────────────────────
app.post('/webhooks/intasend', (req, res) => {
  console.log('Webhook received:', JSON.stringify(req.body));
  // TODO: verify signature and trigger balance update
  res.sendStatus(200);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`FlowPay backend running on port ${PORT} ✓`));