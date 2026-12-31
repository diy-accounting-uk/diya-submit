/*
 * SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
 * Copyright (C) 2006-2026 DIY Accounting Limited
 */

package co.uk.diyaccounting.submit.names;

import co.uk.diyaccounting.submit.SubmitSharedNames;

/** The CodeArtifact store of the private npm package, and the roles that publish to it and read it. */
public class ClosedPackageNames {

    public String domainName;
    public String repositoryName;
    public String domainArn;
    public String repositoryArn;
    public String packageArn;
    public String publishRoleName;
    public String readRoleName;
    public String deploymentRoleName;

    public ClosedPackageNames(SubmitSharedNames.SubmitSharedNamesProps props) {
        var arnPrefix = "arn:aws:codeartifact:%s:%s:".formatted(props.regionName, props.awsAccount);
        this.domainName = "submit";
        this.repositoryName = "closed-packages";
        this.domainArn = arnPrefix + "domain/" + this.domainName;
        this.repositoryArn = arnPrefix + "repository/%s/%s".formatted(this.domainName, this.repositoryName);
        // CodeArtifact's namespace of an npm package is its scope without the @.
        this.packageArn = arnPrefix
                + "package/%s/%s/npm/diya-private/fraud-prevention".formatted(this.domainName, this.repositoryName);
        this.publishRoleName = "submit-%s-closed-package-publish-role".formatted(props.envName);
        this.readRoleName = "submit-%s-closed-package-read-role".formatted(props.envName);
        // scripts/aws-accounts/bootstrap-account.sh makes this role, outside CloudFormation.
        this.deploymentRoleName = "submit-%s-deployment-role".formatted(props.envName);
    }
}
