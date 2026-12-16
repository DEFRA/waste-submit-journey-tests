#!/bin/bash

# This is an example of how to set up floci resources on startup. floci runs it as a start-up hook.
# Uncomment the below to create a floci S3 bucket called 'example-bucket'

# aws --endpoint-url=$FLOCI_URL s3 --region $AWS_REGION mb s3://example-bucket
