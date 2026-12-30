/*
 * SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
 * Copyright (C) 2006-2026 DIY Accounting Limited
 */

package co.uk.diyaccounting.submit.stacks;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import co.uk.diyaccounting.submit.SubmitSharedNames;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import software.amazon.awscdk.App;
import software.amazon.awscdk.Environment;
import software.amazon.awscdk.assertions.Template;

class ClosedPackageStackTest {

    private static Template synthClosedPackageStack() {
        App app = new App();
        SubmitSharedNames sharedNames = SubmitSharedNames.forDocs();
        return Template.fromStack(new ClosedPackageStack(
                app,
                "TestClosedPackageStack",
                ClosedPackageStack.ClosedPackageStackProps.builder()
                        .env(Environment.builder()
                                .account("111111111111")
                                .region("eu-west-2")
                                .build())
                        .crossRegionReferences(false)
                        .envName("docs")
                        .deploymentName("docs")
                        .resourceNamePrefix(sharedNames.envResourceNamePrefix)
                        .cloudTrailEnabled("false")
                        .sharedNames(sharedNames)
                        .build()));
    }

    private static Map<String, Object> theOnlyResource(Template template, String type) {
        var resources = template.findResources(type);
        assertEquals(1, resources.size(), "one " + type);
        return resources.values().iterator().next();
    }

    @SuppressWarnings("unchecked")
    @Test
    void theStackIsOneDomainWithOneRepository() {
        Template template = synthClosedPackageStack();

        var resources = (Map<String, Map<String, Object>>) template.toJSON().get("Resources");
        assertEquals(
                Set.of("AWS::CodeArtifact::Domain", "AWS::CodeArtifact::Repository"),
                Set.copyOf(resources.values().stream()
                        .map(resource -> resource.get("Type"))
                        .toList()));
        assertEquals(
                Map.of("DomainName", "submit"),
                theOnlyResource(template, "AWS::CodeArtifact::Domain").get("Properties"));
    }

    @Test
    void theRepositoryIsInTheDomainWithNoUpstreamAndNoExternalConnection() {
        Template template = synthClosedPackageStack();

        var domainLogicalId = template.findResources("AWS::CodeArtifact::Domain")
                .keySet()
                .iterator()
                .next();
        assertEquals(
                Map.of(
                        "DomainName",
                        Map.of("Fn::GetAtt", List.of(domainLogicalId, "Name")),
                        "RepositoryName",
                        "closed-packages",
                        "Description",
                        "Private npm packages"),
                theOnlyResource(template, "AWS::CodeArtifact::Repository").get("Properties"));
    }

    @Test
    void theStackLeavesNothingBehindWhenItIsDeleted() {
        Template template = synthClosedPackageStack();

        for (var type : Set.of("AWS::CodeArtifact::Domain", "AWS::CodeArtifact::Repository")) {
            assertNull(theOnlyResource(template, type).get("DeletionPolicy"), type);
        }
    }
}
