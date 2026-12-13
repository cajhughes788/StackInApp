export const API_ENDPOINTS = {
  entries: {
    get: "https://getentries-3lc2fwdgwq-uc.a.run.app",
    post: "https://createentry-3lc2fwdgwq-uc.a.run.app",
    patch: "https://editentry-3lc2fwdgwq-uc.a.run.app",
    delete: "https://deleteentry-3lc2fwdgwq-uc.a.run.app",
  },

  expenses: {
    get: "https://getexpenses-3lc2fwdgwq-uc.a.run.app",
    post: "https://createexpense-3lc2fwdgwq-uc.a.run.app",
    patch: "https://editexpense-3lc2fwdgwq-uc.a.run.app",
    delete: "https://deleteexpense-3lc2fwdgwq-uc.a.run.app",
  },

  // Cloud Run URLs follow the deployed function names — these resolve once
  // the invoice functions are deployed.
  invoices: {
    get: "https://getinvoices-3lc2fwdgwq-uc.a.run.app",
    post: "https://createinvoice-3lc2fwdgwq-uc.a.run.app",
    quickCharge: "https://createquickcharge-3lc2fwdgwq-uc.a.run.app",
    patch: "https://editinvoice-3lc2fwdgwq-uc.a.run.app",
    delete: "https://deleteinvoice-3lc2fwdgwq-uc.a.run.app",
    status: "https://updateinvoicestatus-3lc2fwdgwq-uc.a.run.app",
    saveSettings: "https://saveinvoicesettings-3lc2fwdgwq-uc.a.run.app",
    paymentAccount: "https://updatepaymentaccount-3lc2fwdgwq-uc.a.run.app",
    // The customer's pay page (served at /i/… through Hosting); only woken here.
    publicPage: "https://publicinvoice-3lc2fwdgwq-uc.a.run.app",
  },

  // Repeating invoices: POST starts one, PATCH edits / pauses / resumes / stops.
  invoiceSchedules: {
    get: "https://getinvoiceschedules-3lc2fwdgwq-uc.a.run.app",
    save: "https://saveinvoiceschedule-3lc2fwdgwq-uc.a.run.app",
  },

  quotes: {
    get: "https://getquotes-3lc2fwdgwq-uc.a.run.app",
    // POST creates, PATCH edits, DELETE removes a draft.
    save: "https://savequote-3lc2fwdgwq-uc.a.run.app",
    status: "https://updatequotestatus-3lc2fwdgwq-uc.a.run.app",
  },

  recurringRules: {
    get: "https://getrecurringrules-3lc2fwdgwq-uc.a.run.app",
    post: "https://createrecurringrule-3lc2fwdgwq-uc.a.run.app",
    patch: "https://editrecurringrule-3lc2fwdgwq-uc.a.run.app",
    delete: "https://deleterecurringrule-3lc2fwdgwq-uc.a.run.app",
  },

  booking: {
    getSettings: "https://getbookingsettings-3lc2fwdgwq-uc.a.run.app",
    saveSettings: "https://savebookingsettings-3lc2fwdgwq-uc.a.run.app",
    calendarFeedLink: "https://calendarfeedlink-3lc2fwdgwq-uc.a.run.app",
    busyCalendars: "https://busycalendars-3lc2fwdgwq-uc.a.run.app",
  },

  appointments: {
    get: "https://getappointments-3lc2fwdgwq-uc.a.run.app",
    create: "https://createappointment-3lc2fwdgwq-uc.a.run.app",
    update: "https://updateappointment-3lc2fwdgwq-uc.a.run.app",
  },

  clients: {
    get: "https://getclients-3lc2fwdgwq-uc.a.run.app",
    save: "https://saveclient-3lc2fwdgwq-uc.a.run.app",
    merge: "https://mergeclients-3lc2fwdgwq-uc.a.run.app",
  },

  imports: {
    batch: {
      get: "https://getimportbatches-3lc2fwdgwq-uc.a.run.app",
      post: "https://createimportbatch-3lc2fwdgwq-uc.a.run.app",
    },
    items: {
      get: "https://getimportitems-3lc2fwdgwq-uc.a.run.app",
      patch: "https://updateimportitem-3lc2fwdgwq-uc.a.run.app",
    },
  },

  receiptAssets: {
    get: "https://getreceiptasset-3lc2fwdgwq-uc.a.run.app",
    post: "https://createreceiptasset-3lc2fwdgwq-uc.a.run.app",
    delete: "https://deletereceiptasset-3lc2fwdgwq-uc.a.run.app",
    patchUploadStatus: "https://updatereceiptassetuploadstatus-3lc2fwdgwq-uc.a.run.app",
  },

  receiptAnalysis: {
    post: "https://analyzereceipt-3lc2fwdgwq-uc.a.run.app",
  },

  receiptDrafts: {
    get: "https://getreceiptdrafts-3lc2fwdgwq-uc.a.run.app",
    post: "https://createreceiptdraft-3lc2fwdgwq-uc.a.run.app",
    patch: "https://updatereceiptdraft-3lc2fwdgwq-uc.a.run.app",
    commit: "https://commitreceiptdraft-3lc2fwdgwq-uc.a.run.app",
  },

  expenseDuplicateCheck: {
    post: "https://checkduplicateexpense-3lc2fwdgwq-uc.a.run.app",
  },

  taxProfile: {
    get: "https://gettaxprofile-3lc2fwdgwq-uc.a.run.app",
    post: "https://savetaxprofile-3lc2fwdgwq-uc.a.run.app",
  },

  settings: {
    get: (workspaceId: string) =>
      `https://getsettings-3lc2fwdgwq-uc.a.run.app?workspaceId=${workspaceId}`,
    post: (workspaceId: string) =>
      `https://savesettings-3lc2fwdgwq-uc.a.run.app?workspaceId=${workspaceId}`,
  },

  bootstrap: {
    get: (workspaceId: string) =>
      `https://getappbootstrap-3lc2fwdgwq-uc.a.run.app?workspaceId=${workspaceId}`,
  },

  support: {
    submit: "https://submitsupportreport-3lc2fwdgwq-uc.a.run.app",
  },

  clientFailures: {
    post: "https://logclientfailure-3lc2fwdgwq-uc.a.run.app",
  },

  paystubs: {
    get: "https://getpaystubs-3lc2fwdgwq-uc.a.run.app",
    generate: "https://generatepaystub-3lc2fwdgwq-uc.a.run.app",
    generateCurrent: "https://generatecurrentpaystub-3lc2fwdgwq-uc.a.run.app",
  },

  profitLoss: {
    get: "https://getprofitlossstatements-3lc2fwdgwq-uc.a.run.app",
    generate: "https://generateprofitlossstatement-3lc2fwdgwq-uc.a.run.app",
    // New function — confirm the URL in the Firebase console after first deploy.
    insights: "https://getprofitlossinsights-3lc2fwdgwq-uc.a.run.app",
  },

  taxEstimate: {
    // New functions — confirm the URLs in the Firebase console after first deploy.
    get: "https://gettaxestimate-3lc2fwdgwq-uc.a.run.app",
    saveProfile: "https://savetaxestimateprofile-3lc2fwdgwq-uc.a.run.app",
    savePayment: "https://savetaxpayment-3lc2fwdgwq-uc.a.run.app",
    deletePayment: "https://deletetaxpayment-3lc2fwdgwq-uc.a.run.app",
  },

  taxPackage: {
    // New function — confirm the URL in the Firebase console after first deploy.
    url: "https://taxpackage-3lc2fwdgwq-uc.a.run.app",
  },

  allIncome: {
    // New function — confirm the URL in the Firebase console after first deploy.
    get: "https://getallincomesummary-3lc2fwdgwq-uc.a.run.app",
  },

  subscription: {
    get: "https://getsubscription-3lc2fwdgwq-uc.a.run.app",
    createCheckoutSession: "https://createcheckoutsession-3lc2fwdgwq-uc.a.run.app",
    // New functions — confirm the URLs in the Firebase console after first deploy.
    apple: "https://applesubscription-3lc2fwdgwq-uc.a.run.app",
    billingPortal: "https://createbillingportalsession-3lc2fwdgwq-uc.a.run.app",
  },

  user: {
    delete: "https://deleteuserdata-3lc2fwdgwq-uc.a.run.app",
    requestDeletion: "https://requestaccountdeletion-3lc2fwdgwq-uc.a.run.app",
    cancelDeletionRequest:
      "https://cancelaccountdeletionrequest-3lc2fwdgwq-uc.a.run.app",
    signup: "https://signup-3lc2fwdgwq-uc.a.run.app",
  },

  workspaces: {
    create: "https://createworkspace-3lc2fwdgwq-uc.a.run.app",
    update: (workspaceId: string) =>
      `https://updateworkspace-3lc2fwdgwq-uc.a.run.app?workspaceId=${workspaceId}`,
    delete: (workspaceId: string) =>
      `https://deleteworkspace-3lc2fwdgwq-uc.a.run.app?workspaceId=${workspaceId}`,
  },

  plaid: {
    createLinkToken: "https://createplaidlinktoken-3lc2fwdgwq-uc.a.run.app",
    createUpdateLinkToken: "https://createplaidupdatelinktoken-3lc2fwdgwq-uc.a.run.app",
    exchangePublicToken: "https://exchangeplaidpublictoken-3lc2fwdgwq-uc.a.run.app",
    unlinkItem: "https://unlinkplaiditem-3lc2fwdgwq-uc.a.run.app",
    items: "https://getplaiditems-3lc2fwdgwq-uc.a.run.app",
    importHistory: "https://importplaidhistory-3lc2fwdgwq-uc.a.run.app",
    pendingTransactions: "https://getplaidpendingtransactions-3lc2fwdgwq-uc.a.run.app",
    confirmPendingTransaction: "https://confirmplaidpendingtransaction-3lc2fwdgwq-uc.a.run.app",
    updateAccountDefault: "https://updateplaidaccountdefault-3lc2fwdgwq-uc.a.run.app",
    linkMerchantToRecurringRule: "https://linkplaidmerchanttorecurringrule-3lc2fwdgwq-uc.a.run.app",
    merchantMemory: "https://getplaidmerchantmemory-3lc2fwdgwq-uc.a.run.app",
    updateMerchantMemory: "https://updateplaidmerchantmemory-3lc2fwdgwq-uc.a.run.app",
    resetMerchantMemory: "https://resetplaidmerchantmemory-3lc2fwdgwq-uc.a.run.app",
    hiddenTransfers: "https://getplaidhiddentransfers-3lc2fwdgwq-uc.a.run.app",
    restoreHiddenTransfer: "https://restoreplaidhiddentransfer-3lc2fwdgwq-uc.a.run.app",
  },

  devices: {
    registerToken: "https://registerdevicetoken-3lc2fwdgwq-uc.a.run.app",
  },

  voiceEntry: {
    // New function — confirm the URL in the Firebase console after first deploy.
    parse: "https://parsevoiceentry-3lc2fwdgwq-uc.a.run.app",
  },
} as const
