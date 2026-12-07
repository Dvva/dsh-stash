# dsh-stash · 积压篮

> 给 DeepSeek Harness 加一个「先攒着，别急着发」的输入框按钮。
> 零散想法先压进篮子里，不发送、不调模型、不花 token；想好了再一起发到各自会话。

## 它解决什么

- 峰值时段想发消息但不想花贵 token；
- 一句话写到一半，不想让 AI 立刻开始干活；
- 同时管好几个职能不同的会话，每个会话各攒各的，最后分别发回去。

## 用法

1. 在输入框写好一段，点**发送按钮左边的绿色圆按钮** → 内容进积压篮，输入框清空；
2. 切到别的会话，重复上面的动作（每个会话各记各的）；
3. 输入框上方出现条带：`当前会话积压 N 条 · 全部积压 M 条`；
4. 点「全部积压」打开总览：
   - 每个会话一个可折叠分组，显示条数和内容；
   - 每条可以**编辑**（失焦自动保存）或删除；
   - 当前会话：「合并到输入框」→ 合并成 `1. …  2. …`，按 Enter 发送；
   - 其它会话：右边下拉框选目标会话 → 「发送到该会话」，由内核调度器投递。

## 数据在哪

`$DSH_HOME/stash/items.json`（Windows 默认 `C:\Users\<你>\.dsh\stash\items.json`）：
串行写队列 + 临时文件 + `rename` 原子替换，坏文件自动改名 `.corrupt-<时间戳>` 留档。
**刷新、重启、崩进程都不会丢**。

## 已知限制

- 桌面版 URL 是 `dsh-app://app/`，DOM 上也没有 `data-session-id`，**客户端拿不到会话 id**。
  所以分组用 `document.title`（会话标题）做 key；发到其它会话要在下拉框里选一次目标。
- 只攒纯文本，不处理富文本 / 图片 / `@` 引用。

## 安装

```bash
dsh plugin --profile desktop add link:D:/__Codes/dsh-plugins/dsh-stash
```

或从 GitHub / npm：

```bash
dsh plugin --profile desktop add dsh-stash
```

装完**完全退出 DSH 再打开**（宿主半只在启动时加载）。

## 主题

总览右上角「主题」按钮循环切换：跟随 / 浅色 / 深色，选择存在 localStorage。

## License

MIT
