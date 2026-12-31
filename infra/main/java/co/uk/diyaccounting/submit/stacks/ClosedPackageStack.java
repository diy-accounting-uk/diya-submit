/*
 * SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
 * Copyright (C) 2006-2026 DIY Accounting Limited
 */

// spotless:off
// @capability OPS-229 Store a private npm package in CodeArtifact
// - **Use when:** a private npm package needs a store in the ci or the prod account, or a role that publishes or reads it changes.
// - **Does:** ClosedPackageStack creates the CodeArtifact domain `submit` and its repository `closed-packages`, with no upstream and no external connection. IdentityStack creates the publish role, the ci read role and the deployment role's read.
// - **Run:** `npm run cdk:synth-environment`
// - **Entry:** `infra/main/java/co/uk/diyaccounting/submit/stacks/ClosedPackageStack.java`
// - **Files:** infra/main/java/co/uk/diyaccounting/submit/stacks/ClosedPackageStack.java, infra/main/java/co/uk/diyaccounting/submit/names/ClosedPackageNames.java, infra/main/java/co/uk/diyaccounting/submit/stacks/IdentityStack.java
// - **Keywords:** codeartifact, private npm package, package store, publish role, read role
// @end-capability
// spotless:on

package co.uk.diyaccounting.submit.stacks;

import static co.uk.diyaccounting.submit.utils.Kind.infof;
import static co.uk.diyaccounting.submit.utils.KindCdk.cfnOutput;

import co.uk.diyaccounting.submit.SubmitSharedNames;
import org.immutables.value.Value;
import software.amazon.awscdk.Environment;
import software.amazon.awscdk.Stack;
import software.amazon.awscdk.StackProps;
import software.amazon.awscdk.services.codeartifact.CfnDomain;
import software.amazon.awscdk.services.codeartifact.CfnRepository;
import software.constructs.Construct;

/**
 * The store of the private npm package: one CodeArtifact domain with one repository. The repository
 * has no upstream and no external connection, so it serves only what is published to it.
 */
public class ClosedPackageStack extends Stack {

    public final CfnDomain domain;
    public final CfnRepository repository;

    @Value.Immutable
    public interface ClosedPackageStackProps extends StackProps, SubmitStackProps {

        @Override
        Environment getEnv();

        @Override
        @Value.Default
        default Boolean getCrossRegionReferences() {
            return null;
        }

        @Override
        String envName();

        @Override
        String deploymentName();

        @Override
        String resourceNamePrefix();

        @Override
        String cloudTrailEnabled();

        @Override
        SubmitSharedNames sharedNames();

        static ImmutableClosedPackageStackProps.Builder builder() {
            return ImmutableClosedPackageStackProps.builder();
        }
    }

    public ClosedPackageStack(Construct scope, String id, ClosedPackageStackProps props) {
        super(
                scope,
                id,
                StackProps.builder()
                        .env(props.getEnv())
                        .crossRegionReferences(props.getCrossRegionReferences())
                        .build());

        var names = props.sharedNames().closedPackage;
        this.domain = CfnDomain.Builder.create(this, props.resourceNamePrefix() + "-ClosedPackageDomain")
                .domainName(names.domainName)
                .build();
        this.repository = CfnRepository.Builder.create(this, props.resourceNamePrefix() + "-ClosedPackageRepository")
                .domainName(this.domain.getAttrName())
                .repositoryName(names.repositoryName)
                .description("Private npm packages")
                .build();

        cfnOutput(this, "ClosedPackageDomainArn", this.domain.getAttrArn());
        cfnOutput(this, "ClosedPackageRepositoryArn", this.repository.getAttrArn());

        infof("ClosedPackageStack %s created successfully", this.getNode().getId());
    }
}
