// Fake local de AWS para previsualizar el dashboard sin credenciales.
// Cubre STS, EC2, S3, Lambda y CloudWatch (JSON protocol).
import http from 'node:http';

const sts = `<?xml version="1.0" encoding="UTF-8"?>
<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <GetCallerIdentityResult>
    <Arn>arn:aws:iam::123456789012:user/demo</Arn>
    <UserId>AIDAEXAMPLEUSER</UserId>
    <Account>123456789012</Account>
  </GetCallerIdentityResult>
  <ResponseMetadata><RequestId>req-1</RequestId></ResponseMetadata>
</GetCallerIdentityResponse>`;

const ec2 = `<?xml version="1.0" encoding="UTF-8"?>
<DescribeInstancesResponse xmlns="http://ec2.amazonaws.com/doc/2016-11-15/">
  <requestId>req-2</requestId>
  <reservationSet>
    <item>
      <reservationId>r-1</reservationId>
      <instancesSet>
        <item>
          <instanceId>i-0123456789abcdef0</instanceId>
          <imageId>ami-123</imageId>
          <instanceState><code>16</code><name>running</name></instanceState>
          <privateIpAddress>10.0.0.5</privateIpAddress>
          <ipAddress>203.0.113.10</ipAddress>
          <instanceType>t3.micro</instanceType>
          <launchTime>2026-11-20T10:00:00.000Z</launchTime>
          <placement><availabilityZone>us-east-1a</availabilityZone></placement>
          <tagSet><item><key>Name</key><value>web-1</value></item></tagSet>
        </item>
        <item>
          <instanceId>i-0fedcba9876543210</instanceId>
          <instanceState><code>80</code><name>stopped</name></instanceState>
          <instanceType>m5.large</instanceType>
          <launchTime>2026-10-01T08:30:00.000Z</launchTime>
          <placement><availabilityZone>us-east-1b</availabilityZone></placement>
        </item>
      </instancesSet>
    </item>
  </reservationSet>
</DescribeInstancesResponse>`;

const alarms = {
  MetricAlarms: [
    {
      AlarmName: 'High CPU web-1',
      StateValue: 'ALARM',
      MetricName: 'CPUUtilization',
      Namespace: 'AWS/EC2',
      Threshold: 80.0,
      ComparisonOperator: 'GreaterThanThreshold',
      StateUpdatedTimestamp: 1795255200,
    },
  ],
};

const buckets = `<?xml version="1.0" encoding="UTF-8"?>
<ListAllMyBucketsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Owner><ID>owner-id</ID><DisplayName>demo</DisplayName></Owner>
  <Buckets>
    <Bucket><Name>logs-backup</Name><CreationDate>2025-01-15T12:00:00.000Z</CreationDate></Bucket>
    <Bucket><Name>static-site</Name><CreationDate>2024-06-01T09:00:00.000Z</CreationDate></Bucket>
  </Buckets>
</ListAllMyBucketsResult>`;

const functions = {
  Functions: [
    {
      FunctionName: 'hello-world',
      Runtime: 'nodejs20.x',
      MemorySize: 128,
      Timeout: 3,
      CodeSize: 2048,
      LastModified: '2026-11-20T10:00:00.000+0000',
    },
    {
      FunctionName: 'image-resize',
      Runtime: 'python3.12',
      MemorySize: 512,
      Timeout: 30,
      CodeSize: 1048576,
      LastModified: '2026-11-19T08:00:00.000+0000',
    },
  ],
};

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    const action = new URLSearchParams(body).get('Action') ?? '';
    const target = String(req.headers['x-amz-target'] ?? '');
    const url = new URL(req.url, 'http://localhost');

    if (action === 'GetCallerIdentity') {
      res.setHeader('Content-Type', 'text/xml');
      return res.end(sts);
    }
    if (action === 'DescribeInstances') {
      res.setHeader('Content-Type', 'text/xml');
      return res.end(ec2);
    }
    if (action === 'DescribeAlarms' || target.endsWith('DescribeAlarms')) {
      res.setHeader('Content-Type', 'application/x-amz-json-1.0');
      return res.end(JSON.stringify(alarms));
    }
    if (url.pathname.startsWith('/2015-03-31/functions')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(functions));
    }
    if (url.pathname === '/' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/xml');
      return res.end(buckets);
    }
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/xml');
    res.end(
      `<ErrorResponse><Error><Code>InvalidAction</Code><Message>fake: ${req.method} ${url.pathname} ${action}</Message></Error></ErrorResponse>`,
    );
  });
});

const PORT = Number(process.env.DEMO_FAKE_PORT ?? 3998);

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[demo] fake AWS escuchando en http://127.0.0.1:${PORT}`);
});
