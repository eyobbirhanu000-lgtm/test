const dns = require("node:dns");

dns.setServers(["1.1.1.1", "1.0.0.1"]);

async function testDNS() {
  try {
    const records = await dns.promises.resolveSrv(
      "_mongodb._tcp.cluster0.tjenwwq.mongodb.net"
    );

    console.log("MongoDB SRV records:", records);
  } catch (error) {
    console.error("DNS Error:", error);
  }
}

testDNS();