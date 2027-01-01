/*
 * SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
 * Copyright (C) 2006-2026 DIY Accounting Limited
 */

package co.uk.diyaccounting.submit.utils;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The switch of app/lib/fraudPrevention.js: with true a process builds HMRC's fraud prevention headers with the
 * closed package, and with false it sends none. HMRC refuses a request without them, so ci and prod have no synth
 * without the switch.
 */
public final class FraudPreventionSwitch {

    public static final String VARIABLE = "DIYA_FRAUD_PREVENTION_HEADERS";

    private static final List<String> ENVIRONMENTS_THAT_NEED_IT = List.of("ci", "prod");

    private FraudPreventionSwitch() {}

    private static String value() {
        return Kind.envOr(VARIABLE, "false");
    }

    /** Stops the synth of an environment that calls HMRC when the switch is not true. */
    public static void requireFor(String envName) {
        if (ENVIRONMENTS_THAT_NEED_IT.contains(envName) && !"true".equals(value())) {
            throw new IllegalStateException(
                    "%s must be true for the environment %s; .env.%s sets it".formatted(VARIABLE, envName, envName));
        }
    }

    /** The environment of a function of the Lambda image, with the switch in it. */
    public static Map<String, String> withSwitch(Map<String, String> environment) {
        var withSwitch = new HashMap<>(environment);
        withSwitch.put(VARIABLE, value());
        return withSwitch;
    }
}
