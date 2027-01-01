/*
 * SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
 * Copyright (C) 2006-2026 DIY Accounting Limited
 */

package co.uk.diyaccounting.submit.utils;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import co.uk.diyaccounting.submit.SubmitApplication;
import co.uk.diyaccounting.submit.SubmitEnvironment;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junitpioneer.jupiter.ClearEnvironmentVariable;
import org.junitpioneer.jupiter.SetEnvironmentVariable;
import software.amazon.awscdk.App;

class FraudPreventionSwitchTest {

    @ParameterizedTest
    @ValueSource(strings = {"ci", "prod"})
    @ClearEnvironmentVariable(key = "DIYA_FRAUD_PREVENTION_HEADERS")
    void anEnvironmentThatCallsHmrcHasNoSynthWithoutTheSwitch(String envName) {
        var error = assertThrows(IllegalStateException.class, () -> FraudPreventionSwitch.requireFor(envName));
        assertTrue(error.getMessage().contains("DIYA_FRAUD_PREVENTION_HEADERS must be true"));
        assertTrue(error.getMessage().contains(".env." + envName));
    }

    @ParameterizedTest
    @ValueSource(strings = {"ci", "prod"})
    @SetEnvironmentVariable(key = "DIYA_FRAUD_PREVENTION_HEADERS", value = "false")
    void falseStopsTheSynthToo(String envName) {
        assertThrows(IllegalStateException.class, () -> FraudPreventionSwitch.requireFor(envName));
    }

    @ParameterizedTest
    @ValueSource(strings = {"ci", "prod"})
    @SetEnvironmentVariable(key = "DIYA_FRAUD_PREVENTION_HEADERS", value = "true")
    void trueLetsTheSynthGoOnAndReachesTheFunctions(String envName) {
        assertDoesNotThrow(() -> FraudPreventionSwitch.requireFor(envName));
        assertEquals(
                Map.of("A", "b", "DIYA_FRAUD_PREVENTION_HEADERS", "true"),
                FraudPreventionSwitch.withSwitch(Map.of("A", "b")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"ci", "prod"})
    @ClearEnvironmentVariable(key = "DIYA_FRAUD_PREVENTION_HEADERS")
    void bothAppsAskForTheSwitch(String envName) {
        var application = new SubmitApplication.SubmitApplicationProps();
        application.envName = envName;
        var environment = new SubmitEnvironment.SubmitEnvironmentProps();
        environment.envName = envName;
        assertTrue(assertThrows(IllegalStateException.class, () -> new SubmitApplication(new App(), application))
                .getMessage()
                .contains(FraudPreventionSwitch.VARIABLE));
        assertTrue(assertThrows(IllegalStateException.class, () -> new SubmitEnvironment(new App(), environment))
                .getMessage()
                .contains(FraudPreventionSwitch.VARIABLE));
    }

    @Test
    @ClearEnvironmentVariable(key = "DIYA_FRAUD_PREVENTION_HEADERS")
    void anotherEnvironmentRunsWithoutTheHeaders() {
        assertDoesNotThrow(() -> FraudPreventionSwitch.requireFor("test"));
        assertEquals(Map.of("DIYA_FRAUD_PREVENTION_HEADERS", "false"), FraudPreventionSwitch.withSwitch(Map.of()));
    }
}
