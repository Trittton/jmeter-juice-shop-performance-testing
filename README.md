# Load tests with enforced targets

[![Load test](https://github.com/Trittton/jmeter-juice-shop-performance-testing/actions/workflows/load-test.yml/badge.svg)](https://github.com/Trittton/jmeter-juice-shop-performance-testing/actions/workflows/load-test.yml)

A JMeter test of a shopper's journey through [OWASP Juice Shop](https://owasp.org/www-project-juice-shop/) 20.5.0. The run fails when a target is missed, and it only accepts a shop that runs on the same machine.

**[Latest JMeter dashboard](https://trittton.github.io/jmeter-juice-shop-performance-testing/)** from CI

## The question and the targets

Can the shop serve 25 shoppers at the same time, each pausing 1 to 3 seconds between steps?

| Target              | Limit    |
| ------------------- | -------- |
| P95 response time   | â‰¤ 800 ms |
| Failed requests     | â‰¤ 1 %    |
| Requests per second | â‰¥ 10     |

Each virtual user registers once and then repeats: home page, search, log in, add a product, view the basket, remove the product. The pass/fail checks use unrounded measurements after ramp-up. The JMeter dashboard includes ramp-up, so its aggregate numbers can differ from the CI summary.

## Results

Measured on 24 December 2026 on one laptop (Ryzen 7 7435HS, 32 GB) that ran both JMeter and the shop.

**The targets are met, and the result repeats.** Two `load` runs with 25 users, 60 seconds each after the ramp-up:

| Run | Requests | Per second | Failed | P50   | P95   | P99   |
| --- | -------- | ---------- | ------ | ----- | ----- | ----- |
| 1   | 713      | 11.9       | 0 %    | 12 ms | 46 ms | 80 ms |
| 2   | 699      | 11.7       | 0 %    | 12 ms | 46 ms | 74 ms |

**Peak observed throughput on this machine was 55.1 requests per second.** The `capacity` profile adds users step by step, 30 seconds per step:

| Users | Per second | Failed | P50      | P95       |
| ----- | ---------- | ------ | -------- | --------- |
| 50    | 23.1       | 0 %    | 16 ms    | 65 ms     |
| 100   | 44.8       | 0 %    | 27 ms    | 150 ms    |
| 200   | 55.1       | 0 %    | 1,181 ms | 3,343 ms  |
| 400   | 46.6       | 0 %    | 4,798 ms | 12,359 ms |

Up to 100 users, twice the users give twice the throughput. At 200 users, throughput grows much more slowly and P95 exceeds three seconds. The generator and the shop shared a machine, so these results cannot isolate the bottleneck. No request fails at that point, so a test that only counted errors would call 400 users a success.

## What my first version got wrong

An earlier run missed its performance targets. Reviewing the raw data exposed three problems with the test setup.

**Part of the errors came from the script.** All HTTP 500 responses were on "Add to basket". The script put a random one of nine products into the same basket on every pass and never removed it. Juice Shop answers a second add of the same product with HTTP 500, also when there is only one user. Returning 500 there is a defect of the shop, but it has nothing to do with load. The journey now removes the product, so every pass starts with the same state.

**Most of the rest came from a server I did not control.** The test used the public demo site, which dropped 26 of 208 connections. I cannot tell whether that was load, a rate limit or the network, and a public demo should not receive load tests at all. The shop now runs next to the test, and `run.mjs` refuses any other address.

**The throughput target could not be reached.** With 10 users who wait 2 seconds on average before each request, the most the test can send is 10 / 2 = 5 requests per second, however fast the server is. The target was 10. I kept the target and raised the number of users to 25, which gives a ceiling of 12.5.

**A missed target did not fail the build.** It only printed a warning. Now it ends with exit code 1.

## Run it

You need Java 17 or newer, Node 20 or newer, [JMeter 5.6.3](https://jmeter.apache.org/download_jmeter.cgi) and Docker.

```bash
node --test scripts/metrics.test.mjs
docker run --rm -d -p 127.0.0.1:3000:3000 bkimminich/juice-shop:v20.5.0
export JMETER_HOME=/path/to/apache-jmeter-5.6.3
node scripts/run.mjs load        # about 80 seconds, has targets
node scripts/run.mjs capacity    # about 3 minutes, no targets
```

The numbers and the JMeter dashboard are written to `results/`. User counts, durations and targets are in [`profiles.json`](profiles.json). The plan is [`tests/shopper-journey.jmx`](tests/shopper-journey.jmx) and opens in the JMeter GUI.

## Limits

- JMeter and the shop share one machine, so they compete for the processor. The numbers are good for comparing runs on the same machine, not for predicting a production server.
- Juice Shop keeps its data in SQLite inside one Node.js process. A real shop would have other bottlenecks.
- One minute shows no slow memory leaks. That would need a run of several hours.
