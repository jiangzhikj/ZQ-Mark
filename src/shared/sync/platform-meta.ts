import type { SyncPlatformInfo } from './types'

/**
 * Static platform catalog for UI (includes coming-soon private platforms).
 * Active adapters are registered in main/sync/adapter-registry.ts.
 */
export const PLATFORM_CATALOG: Array<
  Pick<SyncPlatformInfo, 'id' | 'name' | 'icon' | 'homepage' | 'capabilities' | 'comingSoon'>
> = [
  {
    id: 'weixin',
    name: '微信公众号',
    icon: 'https://mp.weixin.qq.com/favicon.ico',
    homepage: 'https://mp.weixin.qq.com',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'zhihu',
    name: '知乎',
    icon: 'https://static.zhihu.com/static/favicon.ico',
    homepage: 'https://www.zhihu.com',
    capabilities: ['article', 'draft', 'image_upload', 'tags', 'cover'],
  },
  {
    id: 'weibo',
    name: '微博',
    icon: 'https://weibo.com/favicon.ico',
    // Article editor origin — login here so cookies match publish APIs
    homepage: 'https://card.weibo.com/article/v5/editor',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'xiaohongshu',
    name: '小红书',
    icon: 'https://www.xiaohongshu.com/favicon.ico',
    homepage: 'https://creator.xiaohongshu.com/publish/publish?from=menu&target=article',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'juejin',
    name: '掘金',
    icon: 'https://lf3-cdn-tos.bytescm.com/obj/static/xitu_juejin_web/static/favicons/favicon-32x32.png',
    homepage: 'https://juejin.cn',
    capabilities: ['article', 'draft', 'image_upload', 'tags', 'cover'],
  },
  {
    id: 'csdn',
    name: 'CSDN',
    icon: 'https://g.csdnimg.cn/static/logo/favicon32.ico',
    homepage: 'https://www.csdn.net',
    capabilities: ['article', 'draft', 'image_upload', 'tags', 'cover'],
  },
  {
    id: 'jianshu',
    name: '简书',
    icon: 'https://www.jianshu.com/favicon.ico',
    homepage: 'https://www.jianshu.com/writer',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'toutiao',
    name: '头条号',
    icon: 'https://sf1-cdn-tos.toutiaostatic.com/obj/ttfe/pgcfe/sz/mp_logo.png',
    homepage: 'https://mp.toutiao.com/profile_v4/graphic/publish',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'douyin',
    name: '抖音图文',
    icon: 'https://lf1-cdn-tos.bytegoofy.com/goofy/ies/douyin_web/public/favicon.ico',
    homepage: 'https://creator.douyin.com',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'bilibili',
    name: 'B站专栏',
    icon: 'https://www.bilibili.com/favicon.ico',
    homepage: 'https://member.bilibili.com',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'baijiahao',
    name: '百家号',
    icon: 'https://baijiahao.baidu.com/favicon.ico',
    homepage: 'https://baijiahao.baidu.com',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'yuque',
    name: '语雀',
    icon: 'https://gw.alipayobjects.com/zos/rmsportal/UTjFYEzMSYNzqsXRjNjY.png',
    homepage: 'https://www.yuque.com',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: '51cto',
    name: '51CTO',
    icon: 'https://blog.51cto.com/favicon.ico',
    homepage: 'https://blog.51cto.com',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'oschina',
    name: '开源中国',
    icon: 'https://www.oschina.net/img/favicon.ico',
    homepage: 'https://www.oschina.net',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'cnblogs',
    name: '博客园',
    icon: 'https://www.cnblogs.com/favicon.ico',
    homepage: 'https://www.cnblogs.com',
    capabilities: ['article', 'draft', 'image_upload'],
  },
  {
    id: 'smzdm',
    name: '什么值得买',
    icon: 'https://www.smzdm.com/favicon.ico',
    homepage: 'https://post.smzdm.com/tougao/',
    capabilities: ['article', 'draft', 'image_upload'],
  },
]

export function getCatalogEntry(platformId: string) {
  return PLATFORM_CATALOG.find((p) => p.id === platformId)
}
