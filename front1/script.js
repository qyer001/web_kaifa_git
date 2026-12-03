/* ============================================================
   AI 对话练习页脚本（原生 JS，无依赖）
   列表接口：GET  /api/items        → 加载列表
             POST /api/items       → 新增会话
             DELETE /api/items     → 删除会话（body: {name}）
   对话接口：GET  /api/chat?name=xxx  → 拉取该会话的对话并显示
             POST /api/chat           → 发送问题（服务端入库）
   对话一律以服务端返回为准，不再从 localStorage 读取
   ============================================================ */
(function () {
  'use strict';

  /* ---------- 元素 ---------- */
  var body = document.body;
  var themeBtn = document.getElementById('themeBtn');
  var hiBtn = document.getElementById('hiBtn');
  var likeBtn = document.getElementById('likeBtn');
  var likeCount = document.getElementById('likeCount');
  var msg = document.getElementById('msg');
  var clock = document.getElementById('clock');

  var itemList = document.getElementById('itemList');
  var itemCount = document.getElementById('itemCount');
  var selectedName = document.getElementById('selectedName');
  var requestInfo = document.getElementById('requestInfo');
  var newItemInput = document.getElementById('newItemInput');
  var addBtn = document.getElementById('addBtn');

  var chatTitle = document.getElementById('chatTitle');
  var chatSub = document.getElementById('chatSub');
  var chatMessages = document.getElementById('chatMessages');
  var chatForm = document.getElementById('chatForm');
  var chatInput = document.getElementById('chatInput');

  /* ---------- 接口地址（★ 改成你自己的服务端地址） ---------- */
  var API_LIST = '/api/items';     // GET ：返回名称数组，如 ["111","222"] 或 [{"name":"111"}]
  var API_ADD = '/api/items';      // POST：新增一项，body 为 {"name":"xxx"}，由服务端入库
  var API_DELETE = '/api/items';   // DELETE：删除一项，body 为 {"name":"xxx"}，由服务端删除
  var API_CHAT_GET = '/api/chat';  // GET ：?name=会话名 → 返回该会话的对话列表
  var API_CHAT = '/api/chat';      // POST：body 为 {name, message}，由服务端保存问答

  /* ---------- 1. 切换深/浅主题 ---------- */
  try {
    if (localStorage.getItem('theme') === 'dark') body.classList.add('dark');
  } catch (e) {}
  themeBtn.addEventListener('click', function () {
    var isDark = body.classList.toggle('dark');
    try { localStorage.setItem('theme', isDark ? 'dark' : 'light'); } catch (e) {}
    msg.textContent = isDark ? '已切换到深色模式' : '已切换到浅色模式';
  });

  /* ---------- 2. 打招呼 ---------- */
  var greetings = ['你好呀！', '欢迎来到我的练习页 ~', '很高兴见到你！', '一起学前端吧！'];
  hiBtn.addEventListener('click', function () {
    msg.textContent = greetings[Math.floor(Math.random() * greetings.length)];
  });

  /* ---------- 3. 点赞计数 ---------- */
  var count = 0;
  likeBtn.addEventListener('click', function () {
    likeCount.textContent = ++count;
    msg.textContent = '谢谢你的点赞！';
  });

  /* ---------- 4. 实时时钟 ---------- */
  function updateClock() {
    clock.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  }
  updateClock();
  setInterval(updateClock, 1000);

  /* ============================================================
     5. 列表：加载 + 渲染 + 新增（原接口不变）
     ============================================================ */
  var currentName = '';        // 当前选中的会话名
  var chatCache = {};          // 会话名 → 消息数组（仅作展示缓存，权威数据来自服务端）

  function renderList(items) {
    itemList.innerHTML = '';
    items.forEach(function (name) {
      var li = document.createElement('li');
      li.className = 'item-row';

      // 会话名按钮：点击打开对话
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'item-name';
      btn.setAttribute('data-name', name);
      btn.textContent = name;   // 用 textContent，避免注入风险

      // 删除按钮：只有 data-del，没有 data-name，不会误触发打开会话
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'item-del';
      del.setAttribute('data-del', name);
      del.title = '删除「' + name + '」';
      del.setAttribute('aria-label', '删除 ' + name);
      del.textContent = '×';

      li.appendChild(btn);
      li.appendChild(del);
      itemList.appendChild(li);
    });
    itemCount.textContent = String(items.length);
  }

  function loadItems() {
    requestInfo.textContent = '正在获取列表：GET ' + API_LIST + ' …';
    fetch(API_LIST)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        var raw = JSON.stringify(data);

        // ① 找数组：纯数组或包在 data/items/list/... 里（支持嵌套）
        var wrapKeys = ['data', 'items', 'list', 'result', 'records', 'rows'];
        function findArray(obj, depth) {
          if (Array.isArray(obj)) return obj;
          if (!obj || typeof obj !== 'object' || depth > 3) return null;
          for (var i = 0; i < wrapKeys.length; i++) {
            var v = obj[wrapKeys[i]];
            if (Array.isArray(v)) return v;
            if (v && typeof v === 'object') {
              var found = findArray(v, depth + 1);
              if (found) return found;
            }
          }
          return null;
        }
        var list = findArray(data, 0);

        if (!list) {
          requestInfo.textContent = '返回格式不是数组，原始响应：' + raw.slice(0, 160);
          return;
        }

        // ② 取名称：兼容字符串、数字和多种对象字段名
        var nameKeys = ['name', 'title', 'label', 'itemName', 'item_name', 'value', 'text', 'content'];
        var items = list.map(function (item) {
          if (typeof item === 'string' || typeof item === 'number') return String(item);
          if (item && typeof item === 'object') {
            for (var i = 0; i < nameKeys.length; i++) {
              var v = item[nameKeys[i]];
              if (v !== undefined && v !== null && v !== '') return String(v);
            }
            if (item.id !== undefined && item.id !== null) return String(item.id);
          }
          return '';
        }).filter(function (s) { return s !== ''; });

        renderList(items);
        requestInfo.textContent = '已加载 ' + items.length + ' 项 · GET ' + API_LIST;

        // 刷新后保持当前选中的会话（对话仍以服务端为准，重新拉取）
        if (currentName) {
          var btn = itemList.querySelector('button[data-name="' + cssEscape(currentName) + '"]');
          if (btn) {
            btn.classList.add('active');
            if (chatCache[currentName]) showChat(currentName);
            else loadChat(currentName);
          } else {
            currentName = '';
            resetChat();
          }
        }
      })
      .catch(function (err) {
        requestInfo.textContent = '列表加载失败（' + err.message + '）· GET ' + API_LIST;
      });
  }
  loadItems();   // 每次刷新页面都会执行

  // 简单转义，供 querySelector 使用（避免名称里的特殊字符报错）
  function cssEscape(s) {
    return String(s).replace(/["\\]/g, '\\$&');
  }

  /* ---------- 6. 列表点击：删除（DELETE） / 打开会话（GET 拉取对话） ---------- */
  // 删除会话：先确认，再发 DELETE 请求，成功后刷新列表
  function deleteItem(name, delBtn) {
    if (!window.confirm('确定删除会话「' + name + '」吗？')) return;

    delBtn.disabled = true;
    msg.textContent = '正在删除「' + name + '」…';

    fetch(API_DELETE, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name })
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then(function () {
        msg.textContent = '已删除「' + name + '」，正在刷新列表…';
        delete chatCache[name];                 // 清掉本地展示缓存
        if (currentName === name) {             // 删掉的正是当前会话 → 右侧清空
          currentName = '';
          selectedName.textContent = '无';
          resetChat();
        }
        loadItems();                            // 以服务端数据重建列表
      })
      .catch(function (err) {
        msg.textContent = '删除失败（' + err.message + '）';
        delBtn.disabled = false;                // 失败才恢复按钮，允许重试
      });
  }

  itemList.addEventListener('click', function (event) {
    // ① 删除按钮优先处理（它只有 data-del，不会命中下面的 data-name）
    var delBtn = event.target.closest('button[data-del]');
    if (delBtn) {
      deleteItem(delBtn.getAttribute('data-del'), delBtn);
      return;
    }

    // ② 会话名按钮：打开会话，GET 拉取服务端对话
    var btn = event.target.closest('button[data-name]');
    if (!btn) return;

    var name = btn.getAttribute('data-name');
    currentName = name;
    selectedName.textContent = name;
    itemList.querySelectorAll('button').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');

    loadChat(name);   // ★ 打开会话 = 向服务端读取对话
  });

  /* ---------- 7. 新增会话（接口不变） ---------- */
  function addItem() {
    var name = newItemInput.value.trim();
    if (!name) { msg.textContent = '请先输入会话名称'; newItemInput.focus(); return; }

    addBtn.disabled = true;
    fetch(API_ADD, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name })
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then(function () {
        newItemInput.value = '';
        msg.textContent = '新增成功，正在刷新列表…';
        loadItems();
      })
      .catch(function (err) {
        msg.textContent = '新增失败（' + err.message + '）';
      })
      .then(function () { addBtn.disabled = false; });
  }
  addBtn.addEventListener('click', addItem);
  newItemInput.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') addItem();
  });

  /* ============================================================
     8. AI 对话：从服务端读取 → 显示；发送 POST 后再重新读取
     ============================================================ */

  // 解析服务端返回的对话：兼容数组包裹与多种字段名
  var chatWrapKeys = ['data', 'messages', 'chat', 'chats', 'conversation', 'dialogue', 'history', 'list', 'items', 'records', 'rows', 'result'];
  function findChatArray(obj, depth) {
    if (Array.isArray(obj)) return obj;
    if (!obj || typeof obj !== 'object' || depth > 3) return null;
    for (var i = 0; i < chatWrapKeys.length; i++) {
      var v = obj[chatWrapKeys[i]];
      if (Array.isArray(v)) return v;
      if (v && typeof v === 'object') {
        var found = findChatArray(v, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  function parseMessages(data) {
    var list = findChatArray(data, 0);
    if (!list) return [];
    return list.map(function (m) {
      if (typeof m === 'string' || typeof m === 'number') return { role: 'ai', text: String(m) };
      if (!m || typeof m !== 'object') return null;
      var role = String(m.role || m.sender || m.from || m.type || 'ai');
      var text = m.content || m.text || m.message || m.value;
      if (text === undefined || text === null || text === '') return null;
      return { role: /^(user|me|human)$/i.test(role) ? 'user' : 'ai', text: String(text) };
    }).filter(Boolean);
  }

  // 点击会话：发 GET 请求，用服务端数据库里的对话刷新右侧
  function loadChat(name) {
    chatTitle.textContent = name;
    chatSub.textContent = '正在读取对话…';
    chatMessages.innerHTML = '<p class="chat-empty">正在从服务端读取「' + name + '」的对话…</p>';

    fetch(API_CHAT_GET + '?name=' + encodeURIComponent(name))
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json().catch(function () { return res.text(); });
      })
      .then(function (data) {
        var messages = parseMessages(data);
        chatCache[name] = messages;
        if (currentName === name) {
          chatSub.textContent = '共 ' + messages.length + ' 条消息';
          renderChat(name, messages);
        }
        msg.textContent = '已读取「' + name + '」的对话：' + messages.length + ' 条';
      })
      .catch(function (err) {
        if (currentName === name) {
          chatSub.textContent = '读取失败';
          chatMessages.innerHTML = '<p class="chat-empty">对话读取失败（' + err.message + '）</p>';
        }
        msg.textContent = '读取对话失败（' + err.message + '），请检查 GET 接口';
      });
  }

  // 渲染右侧对话区
  function renderChat(name, messages) {
    chatMessages.innerHTML = '';
    if (!messages.length) {
      var empty = document.createElement('p');
      empty.className = 'chat-empty';
      empty.textContent = '该会话暂无对话，在下方输入消息开始吧';
      chatMessages.appendChild(empty);
      return;
    }
    messages.forEach(function (m) {
      var div = document.createElement('div');
      div.className = 'bubble ' + (m.role === 'user' ? 'user' : 'ai');
      div.textContent = m.text;
      chatMessages.appendChild(div);
    });
    chatMessages.scrollTop = chatMessages.scrollHeight;   // 滚动到最新
  }

  // 从缓存快速显示（列表刷新后避免闪空）
  function showChat(name) {
    var messages = chatCache[name] || [];
    chatTitle.textContent = name;
    chatSub.textContent = '共 ' + messages.length + ' 条消息';
    renderChat(name, messages);
  }

  function resetChat() {
    chatTitle.textContent = '未选择会话';
    chatSub.textContent = '从左侧选择一个会话';
    chatMessages.innerHTML = '<p class="chat-empty">从左侧选择一个会话，即可查看其中存储的 AI 对话</p>';
  }

  // 发送消息：POST 入库 → 成功后重新 GET 拉取，保证显示的是数据库里的内容
  chatForm.addEventListener('submit', function (event) {
    event.preventDefault();
    var text = chatInput.value.trim();
    if (!currentName) { msg.textContent = '请先从左侧选择一个会话'; return; }
    if (!text) return;

    var name = currentName;             // 锁定本次会话，防止请求期间切换
    var sendBtn = chatForm.querySelector('button[type="submit"]');
    sendBtn.disabled = true;
    msg.textContent = '正在发送…';

    fetch(API_CHAT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, message: text })
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then(function () {
        chatInput.value = '';
        msg.textContent = '已发送，正在从服务端刷新对话…';
        if (currentName === name) loadChat(name);   // ★ 以数据库为准重新拉取显示
      })
      .catch(function (err) {
        // 请求失败：不改动对话，输入框内容保留，方便重试
        msg.textContent = '发送失败（' + err.message + '），消息未发送';
      })
      .then(function () {
        sendBtn.disabled = false;
      });
  });
})();
