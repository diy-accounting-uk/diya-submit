/*
 * SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
 * Copyright (C) 2006-2026 DIY Accounting Limited
 */

package co.uk.diyaccounting.submit.names;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.Test;

class TrustedRepositoryTest {

    private static List<TrustedRepository> parse(String json) throws IOException {
        return TrustedRepository.parse(new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void thisRepositoryAndTheOneItReplacesAreTrusted() {
        assertEquals(
                List.of(
                        "repo:diy-accounting-uk/submit.diyaccounting.co.uk:ref:refs/heads/main",
                        "repo:diy-accounting-uk/diya-submit:ref:refs/heads/main",
                        "repo:diy-accounting-uk@283419752/diya-submit@1514976830:ref:refs/heads/main"),
                TrustedRepository.subjectsOf(TrustedRepository.load(), "ref:refs/heads/main"));
    }

    @Test
    void aRepositoryWithAnIdHasBothSubjectsAndOneWorkflowRef() throws IOException {
        var repositories = parse("{\"repositories\":[{\"owner\":\"o\",\"ownerId\":11,\"name\":\"n\",\"id\":22}]}");
        assertEquals(
                List.of("repo:o/n:environment:ci", "repo:o@11/n@22:environment:ci"),
                TrustedRepository.subjectsOf(repositories, "environment:ci"));
        assertEquals(
                "o/n/.github/workflows/x.yml@refs/heads/main",
                repositories.getFirst().mainWorkflowRef("x.yml"));
    }

    @Test
    void oneValueStandsAloneAndMoreAreAList() {
        assertEquals("a", TrustedRepository.conditionValue(List.of("a")));
        assertEquals(List.of("a", "b"), TrustedRepository.conditionValue(List.of("a", "b")));
    }

    @Test
    void aListThatNamesNoRepositoryOrOneTwiceOrAPatternIsRefused() {
        assertThrows(IllegalArgumentException.class, () -> parse("{\"repositories\":[]}"));
        assertThrows(IllegalArgumentException.class, () -> TrustedRepository.subjectsOf(List.of(), "environment:ci"));
        var entry = "{\"owner\":\"o\",\"ownerId\":11,\"name\":\"n\"}";
        assertThrows(IllegalArgumentException.class, () -> parse("{\"repositories\":[%s,%s]}".formatted(entry, entry)));
        assertThrows(IllegalArgumentException.class, () -> new TrustedRepository("o", 11, "*", null));
        assertThrows(IllegalArgumentException.class, () -> new TrustedRepository("o", 11, "n", 0L));
        assertThrows(IllegalArgumentException.class, () -> new TrustedRepository("o", 0, "n", 22L));
    }
}
