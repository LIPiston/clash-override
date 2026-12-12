const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const script = fs.readFileSync(path.join(__dirname, 'global_script.js'), 'utf8')
const main = new Function(`${script}\nreturn main`)()
const result = main({
    proxies: [
        { name: 'HK香港 Test', type: 'ss' },
        { name: 'JP日本 Test', type: 'ss' },
        { name: 'US美国 Test', type: 'ss' },
        { name: 'CA Node', type: 'ss' },
        { name: 'Other Test', type: 'ss' },
    ],
})

const automaticGroups = ['自动选择', '故障转移', '负载均衡']
const excludedGroups = new Set(['默认节点', ...automaticGroups])
const selectableGroups = result['proxy-groups'].filter(
    (group) => group.type === 'select' && !excludedGroups.has(group.name),
)

assert.ok(selectableGroups.length > 0, 'select groups should be generated')
for (const group of selectableGroups) {
    for (const automaticGroup of automaticGroups) {
        assert.ok(
            group.proxies.includes(automaticGroup),
            `${group.name} should include ${automaticGroup}`,
        )
    }
}

const automaticGroupTypes = Object.fromEntries(
    result['proxy-groups']
        .filter((group) => automaticGroups.includes(group.name))
        .map((group) => [group.name, group.type]),
)
assert.deepEqual(automaticGroupTypes, {
    自动选择: 'url-test',
    故障转移: 'fallback',
    负载均衡: 'load-balance',
})

const automaticGroupsByName = Object.fromEntries(
    result['proxy-groups']
        .filter((group) => automaticGroups.includes(group.name))
        .map((group) => [group.name, group]),
)

for (const group of Object.values(automaticGroupsByName)) {
    assert.equal(group.interval, 240)
    assert.equal(group.timeout, 3000)
    assert.equal(group.lazy, false)
    assert.equal(group['max-failed-times'], 3)
    assert.equal(group.url, 'https://www.gstatic.com/generate_204')
}
assert.equal(automaticGroupsByName['自动选择'].tolerance, 100)

const defaultGroup = result['proxy-groups'].find((group) => group.name === '默认节点')
assert.equal(defaultGroup.lazy, false)
for (const group of selectableGroups) {
    assert.equal(group.lazy, false)
}

const regionGroup = result['proxy-groups'].find((group) => group.name === 'HK香港')
assert.equal(regionGroup.type, 'url-test')
assert.equal(regionGroup.proxies.includes('自动选择'), false)
assert.equal(regionGroup.interval, 240)
assert.equal(regionGroup.timeout, 3000)
assert.equal(regionGroup.lazy, false)
assert.equal(regionGroup['max-failed-times'], 3)
assert.equal(regionGroup.tolerance, 100)
assert.equal(regionGroup.url, 'https://www.gstatic.com/generate_204')

const detectedRegionGroup = result['proxy-groups'].find((group) => group.name === 'CA加拿大')
assert.equal(detectedRegionGroup.type, 'url-test')
assert.equal(detectedRegionGroup.interval, 240)
assert.equal(detectedRegionGroup.lazy, false)

const regionSiteGroups = ['日本网站', '香港网站', '美国网站', '俄罗斯网站']
for (const groupName of regionSiteGroups) {
    assert.equal(
        result['proxy-groups'].some((group) => group.name === groupName),
        false,
        `${groupName} should be disabled by default`,
    )
}

const generatedRules = result.rules
const bingComRule = 'DOMAIN-SUFFIX,bing.com,微软服务'
const bingNetRule = 'DOMAIN-SUFFIX,bing.net,微软服务'
const aiRule = 'RULE-SET,ai,国外AI'
assert.ok(generatedRules.includes(bingComRule), 'Bing.com should use 微软服务')
assert.ok(generatedRules.includes(bingNetRule), 'Bing.net should use 微软服务')
assert.ok(
    generatedRules.indexOf(bingComRule) < generatedRules.indexOf(aiRule),
    'Bing.com should be evaluated before the AI rule set',
)
assert.ok(
    generatedRules.indexOf(bingNetRule) < generatedRules.indexOf(aiRule),
    'Bing.net should be evaluated before the AI rule set',
)

// Minecraft 登录认证要经 Microsoft OAuth、Xbox/XSTS 与 Mojang/Minecraft API。
const minecraftLoginDomains = [
    'login.live.com',
    'login.microsoftonline.com',
    'user.auth.xboxlive.com',
    'xsts.auth.xboxlive.com',
    'minecraftservices.com',
    'mojang.com',
]
for (const domain of minecraftLoginDomains) {
    const rule = `DOMAIN-SUFFIX,${domain},微软服务`
    assert.ok(generatedRules.includes(rule), `${domain} should use the 微软服务 proxy group`)
    assert.ok(
        generatedRules.indexOf(rule) < generatedRules.indexOf('GEOSITE,microsoft,微软服务'),
        `${domain} should be matched before the Microsoft geosite fallback`,
    )
}

assert.ok(
    generatedRules.includes('DOMAIN-KEYWORD,tailscale,DIRECT'),
    'Tailscale domains should bypass the proxy',
)
assert.ok(
    generatedRules.includes('DOMAIN-SUFFIX,iydsj.com,DIRECT'),
    'Sports World Campus domains should bypass the proxy',
)
// JianyueLab 登录链路必须整体直连：站点（llm）、Passport 登录页（account）、会话接口
// （passport-api）都在 jianyuelab.net，登录 SDK 却在另一个 TLD 的
// webstatic.jianyuelab.co。漏掉任何一条，登录页和主站就会从不同出口出去，
// Cloudflare 挑战与 Passport 会话校验会随机卡住。
assert.ok(
    generatedRules.includes('RULE-SET,lipiston,DIRECT'),
    'the personal ruleset must be a DIRECT provider',
)
const lipistonRuleset = fs.readFileSync(path.join(__dirname, 'ruleset', 'lipiston.yaml'), 'utf8')
for (const domain of ['jianyuelab.net', 'jianyuelab.co']) {
    assert.ok(
        lipistonRuleset.includes(`- DOMAIN-SUFFIX,${domain}`),
        `${domain} must stay direct or the JianyueLab login flow leaves through a proxy`,
    )
}
// 规则集由 mihomo 在运行时解析，类型拼错（比如 DOMAIN-KEYWOR）不会让本测试失败，
// 却会让整份 provider 加载失败、所有直连规则静默失效。把允许的类型钉住。
for (const rule of lipistonRuleset
    .split('\n')
    .filter((line) => line.trim().startsWith('- '))
    .map((line) => line.trim().slice(2))) {
    assert.match(
        rule,
        /^(DOMAIN|DOMAIN-SUFFIX|DOMAIN-KEYWORD|IP-CIDR|PROCESS-NAME),.+/,
        `ruleset/lipiston.yaml has an invalid rule: ${rule}`,
    )
}
assert.ok(
    generatedRules.includes('PROCESS-NAME,RustDesk,DIRECT'),
    'RustDesk should bypass the proxy',
)
assert.ok(
    generatedRules.includes('PROCESS-NAME,RustDesk.exe,DIRECT'),
    'RustDesk.exe should bypass the proxy',
)
assert.ok(
    generatedRules.includes('PROCESS-NAME,nekosportsworldtool.exe,DIRECT'),
    'nekosportsworldtool.exe should bypass the proxy',
)
assert.ok(
    generatedRules.includes('PROCESS-NAME,nekosportsworldtool,DIRECT'),
    'nekosportsworldtool should bypass the proxy',
)
assert.ok(
    result.dns['fake-ip-filter'].includes('+.tailscale.com'),
    'Tailscale domains should not receive Fake-IP addresses',
)
assert.ok(
    result.sniffer['skip-domain'].includes('+.tailscale.com'),
    'Tailscale domains should bypass sniffing',
)

// Steam 下载的字节从 302 落地域名流出，不是 steamcontent/steamserver。四个落地域名
// 里三个（files.steam.nsclouds.cn / gstore.val.smogfly.com / xz.hzywinf.com）在
// geosite.dat 的 cn 分类里本来就有，跟着 GEOSITE,cn 落「国内网站」；只有
// xz.ty.xiaokuai.com 在任何分类里都不存在，拿到 fake-ip 198.18.8.22 被送进代理组，
// 导致同一 depot 的分片一半直连一半绕代理。所以显式规则保持最小：只钉这一条。
const steamProxyRule = generatedRules.indexOf('GEOSITE,steam,游戏专用')
assert.ok(steamProxyRule > 0, 'the Steam store/community rule should be generated')

const xiaokuaiRule = 'DOMAIN-SUFFIX,xiaokuai.com,DIRECT'
assert.ok(generatedRules.includes(xiaokuaiRule), 'xiaokuai.com has no geosite category, so it needs an explicit rule')
assert.ok(
    generatedRules.indexOf(xiaokuaiRule) < steamProxyRule,
    'xiaokuai.com must be evaluated before GEOSITE,steam so it is not pulled into 游戏专用',
)
assert.ok(
    result.dns['fake-ip-filter'].includes('+.xiaokuai.com'),
    'xiaokuai.com must not receive Fake-IP addresses, or its shard connections enter the proxy',
)
// 这三个域名 geosite:cn 已经覆盖，靠「国内网站」兜底即可，不要再往规则表里堆。
for (const domain of ['nsclouds.cn', 'smogfly.com', 'hzywinf.com', 'eccdnx.com', 'clngaa.com', 'pphimalayanrt.com']) {
    assert.equal(
        generatedRules.some((rule) => rule.startsWith(`DOMAIN-SUFFIX,${domain},`)),
        false,
        `${domain} is already matched by geosite:cn, an explicit rule is redundant`,
    )
    assert.equal(
        result.dns['fake-ip-filter'].includes(`+.${domain}`),
        false,
        `${domain} should keep following geosite:cn instead of getting its own exception`,
    )
}
for (const domain of ['steamcontent.com', 'steamserver.net', 'steam-chat.com']) {
    assert.ok(
        result.dns['fake-ip-filter'].includes(`+.${domain}`),
        `${domain} is already DIRECT, so it must not receive Fake-IP addresses`,
    )
}
// sniffer 是 override-destination: false，嗅探出域名但不改写目标。这些域名一旦拿真实
// IP，连接目标就是 IP，GEOSITE,steam 永不命中，商店/社区分流会漂移。
for (const domain of ['steampowered.com', 'akamaized.net', 'steamstatic.com']) {
    assert.equal(
        result.dns['fake-ip-filter'].includes(`+.${domain}`),
        false,
        `${domain} must stay on fake-ip so GEOSITE,steam keeps matching`,
    )
}
for (const disabledSiteGroup of regionSiteGroups) {
    assert.equal(
        generatedRules.some((rule) => rule.endsWith(`,${disabledSiteGroup}`)),
        false,
        `disabled ${disabledSiteGroup} should not receive generated rules`,
    )
}

const otherExternalGroup = result['proxy-groups'].find((group) => group.name === '其他外网')
assert.ok(otherExternalGroup, '其他外网 group should be generated')
assert.equal(otherExternalGroup.proxies.includes('国内网站'), false)

const downloadGroup = result['proxy-groups'].find((group) => group.name === '下载软件')
assert.ok(downloadGroup, '下载软件 group should be generated')
assert.equal(downloadGroup.proxies.includes('国内网站'), false)

console.log('Selectable group automatic option checks passed')
