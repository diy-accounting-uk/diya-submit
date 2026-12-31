// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/services/companyPackage.js
// Whether a file is a Company package, known before the engine reads it: a form for a sole trader refuses one before the
// engine asks anything about it. The pages have this module through the books bundle.

import { detectBookSource } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { workbookSetFromZipBytes } from "@diy-accounting-uk/diya-gl/dist/app/lib/workbook-set.js";

// The engine tells a Company package from a Self Employed one by this workbook.
const ONLY_IN_A_COMPANY_PACKAGE = "Currentaccount.xlsx";

/**
 * @param {Uint8Array} bytes - the file as the person gave it
 * @returns {Promise<boolean>}
 */
export async function isCompanyPackage(bytes) {
  if (!["package-zip", "package-set"].includes(await detectBookSource(bytes))) return false;
  return (await workbookSetFromZipBytes(bytes)).has(ONLY_IN_A_COMPANY_PACKAGE);
}
