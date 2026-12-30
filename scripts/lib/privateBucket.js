// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// Writes what a script may not show in a public run to an object of a private bucket.

/** The bucket and the key of `s3://<bucket>/<key>`. */
export function parseS3Uri(uri) {
  const [, Bucket, Key] = /^s3:\/\/([^/]+)\/(.+)$/.exec(uri) ?? [];
  if (!Bucket) throw new Error("--to takes s3://<bucket>/<key>");
  return { Bucket, Key };
}

export async function writeToBucket(uri, body, { contentType = "application/json", s3Client } = {}) {
  const { PutObjectCommand, S3Client } = await import("@aws-sdk/client-s3");
  const client = s3Client ?? new S3Client({ region: process.env.AWS_REGION || "eu-west-2" });
  await client.send(new PutObjectCommand({ ...parseS3Uri(uri), Body: body, ContentType: contentType }));
  return uri;
}
