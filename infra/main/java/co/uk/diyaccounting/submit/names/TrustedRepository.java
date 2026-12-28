/*
 * SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
 * Copyright (C) 2006-2026 DIY Accounting Limited
 */

package co.uk.diyaccounting.submit.names;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.stream.Stream;

/**
 * A GitHub repository whose workflows the AWS roles trust, and the claims of its OIDC tokens. The
 * repositories are in {@code trusted-repositories.json}, which
 * {@code scripts/aws-accounts/bootstrap-account.sh} reads too.
 *
 * <p>The subject of a repository that GitHub made with immutable subject claims holds the ids of its
 * owner and of itself. An entry with an {@code id} trusts that subject and the one with names alone; an
 * entry without one trusts the names alone.
 *
 * @param owner the organisation's login
 * @param ownerId the organisation's id
 * @param name the repository's name, without its owner
 * @param id the repository's id, or null
 */
public record TrustedRepository(String owner, long ownerId, String name, Long id) {

    private static final String RESOURCE = "trusted-repositories.json";
    private static final String NAME_PATTERN = "[A-Za-z0-9._-]+";

    private record TrustedRepositories(List<TrustedRepository> repositories) {}

    public TrustedRepository {
        if (owner == null || !owner.matches(NAME_PATTERN) || name == null || !name.matches(NAME_PATTERN)) {
            throw new IllegalArgumentException("A trusted repository needs an owner and a name: " + owner + "/" + name);
        }
        if (ownerId <= 0 || (id != null && id <= 0)) {
            throw new IllegalArgumentException("The ids of " + owner + "/" + name + " must be above zero");
        }
    }

    /** The repositories of the resource, in its order. */
    public static List<TrustedRepository> load() {
        try (InputStream in = TrustedRepository.class.getClassLoader().getResourceAsStream(RESOURCE)) {
            if (in == null) throw new IllegalStateException(RESOURCE + " is not on the classpath");
            return parse(in);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static List<TrustedRepository> parse(InputStream json) throws IOException {
        var repositories =
                new ObjectMapper().readValue(json, TrustedRepositories.class).repositories();
        if (repositories == null || repositories.isEmpty()) {
            throw new IllegalArgumentException(RESOURCE + " lists no repository");
        }
        var fullNames = new HashSet<String>();
        for (var repository : repositories) {
            if (!fullNames.add(repository.fullName())) {
                throw new IllegalArgumentException(RESOURCE + " lists " + repository.fullName() + " twice");
            }
        }
        return List.copyOf(repositories);
    }

    public String fullName() {
        return owner + "/" + name;
    }

    /**
     * The {@code sub} claims to trust for one context.
     *
     * @param context what follows the repository in the claim, such as {@code ref:refs/heads/main}
     */
    Stream<String> subjects(String context) {
        var byName = "repo:%s/%s:%s".formatted(owner, name, context);
        return id == null
                ? Stream.of(byName)
                : Stream.of(byName, "repo:%s@%d/%s@%d:%s".formatted(owner, ownerId, name, id, context));
    }

    /** The {@code job_workflow_ref} claim of a workflow file on main, which holds no id. */
    public String mainWorkflowRef(String workflowFile) {
        return "%s/.github/workflows/%s@refs/heads/main".formatted(fullName(), workflowFile);
    }

    /** The {@code sub} claims to trust for each repository in each context. */
    public static List<String> subjectsOf(List<TrustedRepository> repositories, String... contexts) {
        if (repositories.isEmpty()) throw new IllegalArgumentException("No trusted repository is given");
        return Arrays.stream(contexts)
                .flatMap(context -> repositories.stream().flatMap(repository -> repository.subjects(context)))
                .toList();
    }

    /** One value as itself and more as a list, as IAM writes the value of a condition key. */
    public static Object conditionValue(List<String> values) {
        return values.size() == 1 ? values.getFirst() : values;
    }
}
