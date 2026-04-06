const axios = require('axios');

function getHeaders() {
  return {
    'Authorization':         `Bearer ${process.env.INTASEND_SECRET_KEY}`,
    'X-IntaSend-Public-Key': process.env.INTASEND_PUBLIC_KEY,
    'Content-Type':          'application/json',
  };
}

function getBaseUrl() {
  return process.env.INTASEND_BASE_URL || 'https://payment.intasend.com/api/v1';
}

// ─── Create a WORKING wallet for a new user ───────────────────────────────────
async function createUserWallet(userId, userName) {
  console.log('Creating wallet for:', userId);
  console.log('Using secret key:', process.env.INTASEND_SECRET_KEY?.slice(0, 15) + '...');
  console.log('Using base URL:', getBaseUrl());

  const response = await axios.post(
    `${getBaseUrl()}/wallets/`,
    {
      wallet_type:  'WORKING',
      currency:     'KES',
      label:        `user_${userId}`,
      can_disburse: true,
    },
    { headers: getHeaders() }
  );
  console.log('IntaSend wallet response:', JSON.stringify(response.data));
  return response.data;
}

// ─── Get wallet balance ───────────────────────────────────────────────────────
async function getWalletBalance(walletId) {
  const response = await axios.get(
    `${getBaseUrl()}/wallets/${walletId}/`,
    { headers: getHeaders() }
  );
  return response.data;
}

// ─── STK Push directly into a user's wallet ──────────────────────────────────
async function stkPushToWallet(walletId, phone, amount, firstName, lastName, email, apiRef) {
  const cleanPhone = phone.startsWith('+') ? phone.slice(1) : phone;
  const response = await axios.post(
    `${getBaseUrl()}/payment/mpesa-stk-push/`,
    {
      public_key:   process.env.INTASEND_PUBLIC_KEY,
      currency:     'KES',
      amount:       Math.round(amount),
      phone_number: cleanPhone,
      api_ref:      apiRef,
      email,
      first_name:   firstName,
      last_name:    lastName,
      wallet_id:    walletId,
    },
    { headers: getHeaders() }
  );
  return response.data;
}

// ─── Check STK push status ────────────────────────────────────────────────────
async function checkStkStatus(invoiceId) {
  const response = await axios.post(
    `${getBaseUrl()}/payment/status/`,
    {
      invoice_id: invoiceId,
      public_key: process.env.INTASEND_PUBLIC_KEY,
    },
    { headers: getHeaders() }
  );
  return response.data;
}

// ─── Send from user wallet to M-Pesa (B2C) ───────────────────────────────────
async function sendFromWallet(walletId, recipientPhone, amountKES, recipientName, note) {
  const cleanPhone = recipientPhone.startsWith('+') ? recipientPhone.slice(1) : recipientPhone;
  const feeRate    = parseFloat(process.env.FEE_RATE || '0.015');
  const fee        = amountKES * feeRate;

  const initiate = await axios.post(
    `${getBaseUrl()}/send-money/initiate/`,
    {
      currency:          'KES',
      source_wallet_id:  walletId,
      requires_approval: 'NO',
      transactions: [
        {
          name:      recipientName,
          account:   cleanPhone,
          amount:    Math.round(amountKES),
          narrative: note || 'FlowPay Transfer',
        },
      ],
    },
    { headers: getHeaders() }
  );

  const trackingId = initiate.data?.tracking_id;
  if (!trackingId) throw new Error(initiate.data?.detail ?? 'Transfer initiation failed');

  const approve = await axios.post(
    `${getBaseUrl()}/send-money/approve/`,
    { tracking_id: trackingId },
    { headers: getHeaders() }
  );

  if (fee > 0) await moveFeesToSettlement(walletId, fee);

  return { tracking_id: trackingId, fee, data: approve.data };
}

// ─── Pay Bill from user wallet ────────────────────────────────────────────────
async function payBillFromWallet(walletId, billNumber, accountNumber, amountKES, businessName) {
  const feeRate = parseFloat(process.env.FEE_RATE || '0.015');
  const fee     = amountKES * feeRate;

  const initiate = await axios.post(
    `${getBaseUrl()}/send-money/initiate/`,
    {
      currency:          'KES',
      source_wallet_id:  walletId,
      requires_approval: 'NO',
      transactions: [
        {
          name:              businessName || `Paybill ${billNumber}`,
          account:           billNumber,
          account_type:      'PayBill',
          account_reference: accountNumber || billNumber,
          amount:            Math.round(amountKES),
          narrative:         'Bill Payment via FlowPay',
        },
      ],
    },
    { headers: getHeaders() }
  );

  const trackingId = initiate.data?.tracking_id;
  if (!trackingId) throw new Error(initiate.data?.detail ?? 'Payment failed');

  const approve = await axios.post(
    `${getBaseUrl()}/send-money/approve/`,
    { tracking_id: trackingId },
    { headers: getHeaders() }
  );

  if (fee > 0) await moveFeesToSettlement(walletId, fee);

  return { tracking_id: trackingId, fee, data: approve.data };
}

// ─── Pay Till from user wallet ────────────────────────────────────────────────
async function payTillFromWallet(walletId, tillNumber, amountKES, businessName) {
  const feeRate = parseFloat(process.env.FEE_RATE || '0.015');
  const fee     = amountKES * feeRate;

  const initiate = await axios.post(
    `${getBaseUrl()}/send-money/initiate/`,
    {
      currency:          'KES',
      source_wallet_id:  walletId,
      requires_approval: 'NO',
      transactions: [
        {
          name:         businessName || `Till ${tillNumber}`,
          account:      tillNumber,
          account_type: 'TillNumber',
          amount:       Math.round(amountKES),
          narrative:    'Till Payment via FlowPay',
        },
      ],
    },
    { headers: getHeaders() }
  );

  const trackingId = initiate.data?.tracking_id;
  if (!trackingId) throw new Error(initiate.data?.detail ?? 'Payment failed');

  const approve = await axios.post(
    `${getBaseUrl()}/send-money/approve/`,
    { tracking_id: trackingId },
    { headers: getHeaders() }
  );

  if (fee > 0) await moveFeesToSettlement(walletId, fee);

  return { tracking_id: trackingId, fee, data: approve.data };
}

// ─── Move fees from user wallet to your settlement account ────────────────────
async function moveFeesToSettlement(fromWalletId, feeAmount) {
  try {
    await axios.post(
      `${getBaseUrl()}/wallets/${fromWalletId}/intra_transfer/`,
      {
        narrative:    'FlowPay transaction fee',
        transactions: [
          {
            account:  'SETTLEMENT',
            amount:   Math.round(feeAmount * 100) / 100,
            currency: 'KES',
          },
        ],
      },
      { headers: getHeaders() }
    );
  } catch (err) {
    console.error('Fee transfer failed:', err.response?.data ?? err.message);
  }
}

// ─── FlowPay to FlowPay internal transfer ─────────────────────────────────────
async function internalTransfer(fromWalletId, toWalletId, amountKES, narrative) {
  const feeRate = parseFloat(process.env.FEE_RATE || '0.015');
  const fee     = amountKES * feeRate;

  const response = await axios.post(
    `${getBaseUrl()}/wallets/${fromWalletId}/intra_transfer/`,
    {
      narrative,
      transactions: [
        {
          account:  toWalletId,
          amount:   Math.round(amountKES),
          currency: 'KES',
        },
      ],
    },
    { headers: getHeaders() }
  );

  if (fee > 0) await moveFeesToSettlement(fromWalletId, fee);

  return response.data;
}

module.exports = {
  createUserWallet,
  getWalletBalance,
  stkPushToWallet,
  checkStkStatus,
  sendFromWallet,
  payBillFromWallet,
  payTillFromWallet,
  moveFeesToSettlement,
  internalTransfer,
};










// const axios = require('axios');

// const BASE_URL = process.env.INTASEND_BASE_URL;
// const headers  = {
//   'Authorization':         `Token ${process.env.INTASEND_SECRET_KEY}`,
//   'X-IntaSend-Public-Key': process.env.INTASEND_PUBLIC_KEY,
//   'Content-Type':          'application/json',
// };

// // ─── Create a WORKING wallet for a new user ───────────────────────────────────
// async function createUserWallet(userId, userName) {
//   const response = await axios.post(
//     `${BASE_URL}/wallets/`,
//     {
//       wallet_type: 'WORKING',
//       currency:    'KES',
//       label:       `user_${userId}`, // unique label per user
//       can_disburse: true,            // allows sending out from this wallet
//     },
//     { headers }
//   );
//   console.log('Intasend wallet response:', JSON.stringify(response.data));
//   return response.data; // contains wallet_id
// }

// // ─── Get wallet balance ───────────────────────────────────────────────────────
// async function getWalletBalance(walletId) {
//   const response = await axios.get(
//     `${BASE_URL}/wallets/${walletId}/`,
//     { headers }
//   );
//   return response.data;
// }

// // ─── STK Push directly into a user's wallet ──────────────────────────────────
// async function stkPushToWallet(walletId, phone, amount, firstName, lastName, email, apiRef) {
//   const cleanPhone = phone.startsWith('+') ? phone.slice(1) : phone;
//   const response = await axios.post(
//     `${BASE_URL}/payment/mpesa-stk-push/`,
//     {
//       public_key:   process.env.INTASEND_PUBLIC_KEY,
//       currency:     'KES',
//       amount:       Math.round(amount),
//       phone_number: cleanPhone,
//       api_ref:      apiRef,
//       email,
//       first_name:   firstName,
//       last_name:    lastName,
//       wallet_id:    walletId, // ← money goes into THIS wallet
//     },
//     { headers }
//   );
//   return response.data;
// }

// // ─── Check STK push status ────────────────────────────────────────────────────
// async function checkStkStatus(invoiceId) {
//   const response = await axios.post(
//     `${BASE_URL}/payment/status/`,
//     {
//       invoice_id: invoiceId,
//       public_key: process.env.INTASEND_PUBLIC_KEY,
//     },
//     { headers }
//   );
//   return response.data;
// }

// // ─── Send from user wallet to M-Pesa (B2C) ───────────────────────────────────
// async function sendFromWallet(walletId, recipientPhone, amountKES, recipientName, note) {
//   const cleanPhone = recipientPhone.startsWith('+') ? recipientPhone.slice(1) : recipientPhone;
//   const feeRate    = parseFloat(process.env.FEE_RATE);
//   const fee        = amountKES * feeRate;
//   const totalKES   = amountKES + fee;

//   // Step 1 — Initiate from user's wallet
//   const initiate = await axios.post(
//     `${BASE_URL}/send-money/initiate/`,
//     {
//       currency:          'KES',
//       source_wallet_id:  walletId, // ← deduct from THIS user's wallet
//       requires_approval: 'NO',
//       transactions: [
//         {
//           name:      recipientName,
//           account:   cleanPhone,
//           amount:    Math.round(amountKES), // recipient gets the amount
//           narrative: note ?? 'FlowPay Transfer',
//         },
//       ],
//     },
//     { headers }
//   );

//   const trackingId = initiate.data?.tracking_id;
//   if (!trackingId) throw new Error(initiate.data?.detail ?? 'Transfer initiation failed');

//   // Step 2 — Approve
//   const approve = await axios.post(
//     `${BASE_URL}/send-money/approve/`,
//     { tracking_id: trackingId },
//     { headers }
//   );

//   // Step 3 — Move fee to your settlement account
//   if (fee > 0) {
//     await moveFeesToSettlement(walletId, fee);
//   }

//   return { tracking_id: trackingId, fee, data: approve.data };
// }

// // ─── Pay Bill from user wallet ────────────────────────────────────────────────
// async function payBillFromWallet(walletId, billNumber, accountNumber, amountKES, businessName) {
//   const feeRate  = parseFloat(process.env.FEE_RATE);
//   const fee      = amountKES * feeRate;
//   const totalKES = amountKES + fee;

//   const initiate = await axios.post(
//     `${BASE_URL}/send-money/initiate/`,
//     {
//       currency:          'KES',
//       source_wallet_id:  walletId,
//       requires_approval: 'NO',
//       transactions: [
//         {
//           name:              businessName ?? `Paybill ${billNumber}`,
//           account:           billNumber,
//           account_type:      'PayBill',
//           account_reference: accountNumber || billNumber,
//           amount:            Math.round(amountKES),
//           narrative:         'Bill Payment via FlowPay',
//         },
//       ],
//     },
//     { headers }
//   );

//   const trackingId = initiate.data?.tracking_id;
//   if (!trackingId) throw new Error(initiate.data?.detail ?? 'Payment failed');

//   const approve = await axios.post(
//     `${BASE_URL}/send-money/approve/`,
//     { tracking_id: trackingId },
//     { headers }
//   );

//   if (fee > 0) await moveFeesToSettlement(walletId, fee);

//   return { tracking_id: trackingId, fee, data: approve.data };
// }

// // ─── Pay Till from user wallet ────────────────────────────────────────────────
// async function payTillFromWallet(walletId, tillNumber, amountKES, businessName) {
//   const feeRate  = parseFloat(process.env.FEE_RATE);
//   const fee      = amountKES * feeRate;

//   const initiate = await axios.post(
//     `${BASE_URL}/send-money/initiate/`,
//     {
//       currency:          'KES',
//       source_wallet_id:  walletId,
//       requires_approval: 'NO',
//       transactions: [
//         {
//           name:         businessName ?? `Till ${tillNumber}`,
//           account:      tillNumber,
//           account_type: 'TillNumber',
//           amount:       Math.round(amountKES),
//           narrative:    'Till Payment via FlowPay',
//         },
//       ],
//     },
//     { headers }
//   );

//   const trackingId = initiate.data?.tracking_id;
//   if (!trackingId) throw new Error(initiate.data?.detail ?? 'Payment failed');

//   const approve = await axios.post(
//     `${BASE_URL}/send-money/approve/`,
//     { tracking_id: trackingId },
//     { headers }
//   );

//   if (fee > 0) await moveFeesToSettlement(walletId, fee);

//   return { tracking_id: trackingId, fee, data: approve.data };
// }

// // ─── Move fees from user wallet to your settlement account ────────────────────
// async function moveFeesToSettlement(fromWalletId, feeAmount) {
//   try {
//     await axios.post(
//       `${BASE_URL}/wallets/${fromWalletId}/intra_transfer/`,
//       {
//         narrative:    'FlowPay transaction fee',
//         transactions: [
//           {
//             account:  'SETTLEMENT', // moves to your main settlement account
//             amount:   Math.round(feeAmount * 100) / 100,
//             currency: 'KES',
//           },
//         ],
//       },
//       { headers }
//     );
//   } catch (err) {
//     // Fee transfer failure should not block the main transaction
//     console.error('Fee transfer failed:', err.response?.data ?? err.message);
//   }
// }

// // ─── FlowPay to FlowPay internal transfer ─────────────────────────────────────
// async function internalTransfer(fromWalletId, toWalletId, amountKES, narrative) {
//   const feeRate = parseFloat(process.env.FEE_RATE);
//   const fee     = amountKES * feeRate;

//   // Move net amount to recipient wallet
//   const response = await axios.post(
//     `${BASE_URL}/wallets/${fromWalletId}/intra_transfer/`,
//     {
//       narrative,
//       transactions: [
//         {
//           account:  toWalletId,
//           amount:   Math.round(amountKES),
//           currency: 'KES',
//         },
//       ],
//     },
//     { headers }
//   );

//   // Move fee to settlement
//   if (fee > 0) await moveFeesToSettlement(fromWalletId, fee);

//   return response.data;
// }

// module.exports = {
//   createUserWallet,
//   getWalletBalance,
//   stkPushToWallet,
//   checkStkStatus,
//   sendFromWallet,
//   payBillFromWallet,
//   payTillFromWallet,
//   moveFeesToSettlement,
//   internalTransfer,
// };