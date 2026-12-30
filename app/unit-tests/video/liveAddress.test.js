// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/liveAddress.test.js

import { describe, test, expect } from "vitest";
import { barredFromLiveSite, localSiteOrigin, onwardPage } from "../../../scripts/lib/video/liveAddress.js";

describe("localSiteOrigin", () => {
  test("is the origin of a site on this machine", () => {
    expect(localSiteOrigin("http://localhost:3000/")).toBe("http://localhost:3000");
    expect(localSiteOrigin("http://127.0.0.1:8080/index.html")).toBe("http://127.0.0.1:8080");
  });

  test.each(["https://submit.diyaccounting.co.uk/", "https://ci-submit.diyaccounting.co.uk/", "http://localhost.example.com/"])(
    "refuses %s",
    (baseUrl) => {
      expect(() => localSiteOrigin(baseUrl)).toThrow(/records the simulator on this machine, not https?:\/\//);
    },
  );
});

describe("barredFromLiveSite", () => {
  test("resolves the live host to nothing and keeps the proxy from it", () => {
    const { args, env } = barredFromLiveSite({ LANG: "en_GB.UTF-8", no_proxy: "localhost" });
    expect(args).toEqual(["--host-resolver-rules=MAP submit.diyaccounting.co.uk ~NOTFOUND"]);
    expect(env).toEqual({
      LANG: "en_GB.UTF-8",
      no_proxy: "localhost,submit.diyaccounting.co.uk",
      NO_PROXY: "localhost,submit.diyaccounting.co.uk",
    });
  });

  test("needs no proxy setting", () => {
    expect(barredFromLiveSite({}).env.no_proxy).toBe("submit.diyaccounting.co.uk");
  });
});

describe("onwardPage", () => {
  test("an address cannot end the script that opens it", () => {
    const page = onwardPage("https://submit.diyaccounting.co.uk/?state=</script><script>alert(1)</script>");
    expect(page.match(/<\/script>/g)).toHaveLength(1);
  });
});
