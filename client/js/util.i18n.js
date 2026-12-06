// Simple i18n utility for NodeCrypt
// NodeCrypt 简单国际化工具

// Language definitions
// 语言定义
const LANGUAGES = {
	en: {
		code: 'en',
		name: 'English',
		flag: '🇺🇸',
		translations: {
			// Meta tags for SEO
			'meta.description': 'NodeCrypt - True end-to-end encrypted chat system, no database, all messages encrypted locally, server only relays encrypted data, supports Cloudflare Workers, Docker, self-hosting and local development.',
			'meta.keywords': 'end-to-end encryption, security, chat, WebSocket, Cloudflare Workers, JavaScript, E2EE, anonymous communication, AES, ECDH, RSA, ChaCha20, security, open source, NodeCrypt, shuaiplus',
			'meta.og_title': 'NodeCrypt - End-to-End Encrypted Chat System',
			'meta.og_description': 'NodeCrypt is a zero-knowledge, end-to-end encrypted open source chat system where all encryption and decryption is done locally on the client side, and servers cannot access plaintext. Supports multi-platform deployment, secure, anonymous, no message history.',
			'meta.twitter_title': 'NodeCrypt - End-to-End Encrypted Chat System',
			'meta.twitter_description': 'NodeCrypt is a zero-knowledge, end-to-end encrypted open source chat system where all encryption and decryption is done locally on the client side, and servers cannot access plaintext.',
			
			// Login and main UI
			'ui.enter_node': 'Enter a Room',
			'ui.username': 'Username',
			'ui.node_name': 'Room Name',
			'ui.node_password': 'Room Password',
			'ui.optional': '(optional)',
			'ui.enter': 'ENTER',
			'ui.connecting': 'Connecting...',
			'ui.node_exists': 'Room already exists',
			'ui.name_taken': 'That nickname is taken in this room, pick another one',
			'ui.has_password': 'password protected',
			'ui.wrong_password': 'Wrong password',
			'ui.verifying': 'Verifying room...',
			'ui.show_password': 'Show password',
			'ui.hide_password': 'Hide password',
			'ui.random_password': 'Random strong password',
			'ui.connect_failed': 'Could not connect, check the room name or your network',
			'ui.room_already_open': 'That room is already open, switched to it',
			'ui.room_name_open': 'A room with this name is already open, pick another name or leave it first',
			'ui.my_name': 'My Name',
			'ui.members': 'Members',
			'ui.message': 'Message',
			'ui.private_message_to': 'Private Message to',
			'ui.me': ' (me)',
			'ui.anonymous': 'Anonymous',
			'ui.start_private_chat': 'Select for private chat',
			'ui.recent_rooms': 'Recently visited',
			'ui.history': 'Room history',
			'ui.history_clear': 'Clear all history',
			'ui.history_clear_confirm': 'Clear all saved room history on this device?',
			'ui.history_empty': 'No rooms yet',
			'ui.history_empty_hint': 'Your chat history is saved on this device',
			'ui.me_prefix': 'Me: ',
			'ui.recent_remove': 'Remove from history',
			'ui.messages_unit': 'messages',
			'ui.message_one_unit': 'message',
			'ui.send_file': 'Send file',
			'ui.more_actions': 'More',
			'msg.quoted_recalled': 'Message recalled',
			'dir.only_active': 'Only rooms with people online right now',
			'call.video_call_short': 'Video call',
			'ui.history_room_tab': 'Room',
			'ui.history_private_line': 'chat with {name} · {count} messages',
			'ui.history_viewer_private_empty': 'No private messages yet',
			'ui.private_banner': 'Private chat with {name}, nobody else in the room can see it',
			'ui.private_back': 'Back to room',
			'ui.today': 'Today',
			'ui.yesterday': 'Yesterday',
			'ui.me_short': 'me',
			'ui.image': 'image',
			'ui.file': 'file',
			'ui.cancel': 'Cancel',
			'ui.save': 'Save',
			'ui.quote_empty': '(no text)',
			'ui.mention_title': 'Notify someone',
			'ui.history_viewer_empty': 'No messages saved here yet',
			'ui.history_viewer_note': 'Stored on this device - viewing does not connect to the room',
			'ui.history_viewer_local': 'This device only',
			'ui.history_viewer_enter': 'Enter room',
			'ui.history_viewer_delete': 'Delete',
			'ui.history_delete_confirm': 'Delete this local record? It only affects this device.',
			'msg.copy': 'Copy',
			'msg.quote': 'Quote',
			'msg.recall': 'Recall',
			'msg.recalled': 'Message recalled',
			'dir.title': 'Public rooms',
			'dir.refresh': 'Refresh',
			'dir.loading': 'Loading...',
			'dir.empty': 'No public rooms yet',
			'dir.empty_hint': 'Open a room and publish it from the more menu',
			'dir.unavailable': 'This server has no room directory',
			'dir.unavailable_hint': 'You can still type a room name to enter',
			'dir.online': 'online',
			'dir.need_password': 'Password required',
			'dir.need_password_hint': 'This room needs a password, type it and press ENTER',
			'dir.publish_menu': 'Publish to home',
			'dir.publish_title': 'Publish to home',
			'dir.publish_desc': 'Others will see this room name on the home page. Messages still stay encrypted for members only.',
			'dir.publish_check': 'Show this room in the public list',
			'dir.publish_desc_label': 'One-line description (optional)',
			'dir.publish_desc_ph': 'What is this room about...',
			'dir.password_note': 'This room has a password: people still need it to enter',
			'dir.no_password_note': 'No password: anyone will be able to enter',
			'dir.published': 'Published to the home page',
			'dir.unpublished': 'Removed from the home page',
			'dir.publish_failed': 'Publishing failed',
			'dir.publish_forbidden': 'This room name was already published by someone else',
			'dir.publish_offline': 'This server has no directory, or the network is down',
			'settings.avatar': 'Profile',
			'settings.avatar_hint': 'Your avatar is only sent to people in the same room',
			'settings.avatar_upload': 'Upload avatar',
			'settings.avatar_reset': 'Use default',
			'settings.link_preview': 'Link previews',
			'settings.link_preview_desc': 'Fetch page titles for links (the URL is sent to this server)',
			'call.mic_off': 'Mic off',
			'call.cam_off_short': 'Camera off',
			'ui.just_now': 'just now',
			'ui.minutes_ago': 'min ago',
			'ui.hours_ago': 'h ago',
			'ui.days_ago': 'd ago',
			
			// Settings panel
			'settings.title': 'Settings',
			'settings.notification': 'Notification Settings',
			'settings.theme': 'Theme Settings',
			'settings.language': 'Language Settings',
			'settings.desktop_notifications': 'Desktop Notifications',
			'settings.sound_notifications': 'Sound Notifications',
			'settings.language_switch': 'Language',
			'settings.chinese': 'Chinese',
			'settings.english': 'English',
			
			// File upload and transfer
			'file.selected_files': 'Selected Files',
			'file.clear_all': 'Clear All',
			'file.cancel': 'Cancel',
			'file.send_files': 'Send Files',			'file.sending': 'Sending',
			'file.receiving': 'Receiving',
			'file.files': 'files',
			'file.total': 'Total',
			'file.files_selected': '{count} files selected, {size} total',
			'voice.title': 'Voice message',
			'voice.audio_file': 'Audio file',
			'voice.play': 'Play',
			'voice.recording': 'Recording...',
			'voice.send': 'Send',
			'voice.start': 'Send a voice message',
			'voice.permission': 'Microphone permission is needed to record',
			'voice.unsupported': 'Recording is not supported in this browser',
			'voice.too_short': 'Too short, hold on a bit longer',
			'file.inline_hint': 'shown in chat',
			'file.video_too_big': 'is larger than the inline limit, sending as a file',
			'file.upload_files': 'Upload Files',
			'file.attach_file': 'Attach file',
			'file.no_password_required': 'No password required',
			'file.drag_drop': 'Drag and drop files here',
			'file.or': 'or',
			'file.browse_files': 'browse files',
			
			// Notifications and messages
			'notification.enabled': 'Notifications enabled',
			'notification.alert_here': 'You will receive alerts here.',
			'notification.not_supported': 'Notifications are not supported by your browser.',
			'notification.allow_browser': 'Please allow notifications in your browser settings.',
			'notification.image': '[image]',
			'notification.private': '(Private)',
			
			// Actions and menu
			'action.share': 'Share',
			'action.exit': 'Exit',
			'action.emoji': 'Emoji',
			'action.settings': 'Settings',
			'action.back': 'Back',
			'action.copied': 'Copied to clipboard!',
			'action.share_copied': 'Share link copied!',
			'action.copy_failed': 'Copy failed, text:',
			'action.copy_url_failed': 'Copy failed, url:',
			'action.nothing_to_copy': 'Nothing to copy',
			'action.copy_not_supported': 'Copy not supported in this environment',
			'action.action_failed': 'Action failed. Please try again.',
			'action.cannot_share': 'Cannot share:',
					// System messages
			'system.security_warning': '⚠️ This link uses an old format. Room data is not encrypted.',
			'system.file_send_failed': 'Failed to send files:',
			'system.joined': 'joined the conversation',
			'system.left': 'left the conversation',
			'system.secured': 'connection secured',
			'system.private_message_failed': 'Cannot send private message to',
			'system.private_file_failed': 'Cannot send private file to',
			'system.user_not_connected': 'User might not be fully connected.',
			'system.send_failed': 'Send failed: the content is too large or the connection is gone.',
			'system.cloud_uploading': 'Uploading…',
			'system.cloud_upload_failed': 'Cloud upload failed',
			'system.cloud_file_too_large': 'File exceeds the cloud upload limit',

			// Voice / video calls (WebRTC)
			// 语音 / 视频通话（WebRTC）
			'call.audio_call': 'Voice call',
			'call.video_call': 'Video call',
			'call.start_voice_call': 'Start voice call',
			'call.start_video_call': 'Start video call',
			'call.start_failed': 'Failed to start the call, please retry',
			'call.signal_failed': 'Failed to send call signaling, please retry',

			'call.people_unit': ' people',
			'call.waiting_members': 'Waiting for members to join…',
			'call.calling_peers': 'Inviting members…',
			'call.invite_hint': 'invites you to a call',
			'call.invite_video_desc': 'invites you to a video call',
			'call.invite_audio_desc': 'invites you to a voice call',
			'call.joining': 'Joining…',
			'call.join': 'Join',
			'call.join_failed': 'Failed to join the call, please retry',
			'call.you_left': 'You left the call',
			'call.host_left': 'The host ended the call',
			'call.public_call': 'Open call',
			'call.my_call': 'My call',
			'call.me': 'Me',
			'call.public_toggle': 'Open: anyone in this room can join',
			'call.banner_suffix': 'started a',
			'call.start': 'Start call',
			'call.cancel': 'Cancel',
			'call.room_full': 'The call is full',
			'call.tile_failed': 'Connection lost',
			'call.tile_reconnecting': 'Reconnecting…',
			'call.select_members': 'Select members',
			'call.choose_peer_audio': 'Choose someone to call',
			'call.choose_peer_video': 'Choose someone to video call',
			'call.calling_peer': 'Calling…',
			'call.incoming_hint': 'Incoming call',
			'call.connecting': 'Connecting…',
			'call.connected': 'Connected',
			'call.accept': 'Accept',
			'call.decline': 'Decline',
			'call.mute': 'Mute',
			'call.unmute': 'Unmute',
			'call.cam_on': 'Turn camera on',
			'call.cam_off': 'Turn camera off',
			'call.hang_up': 'Hang up',
			'call.requesting_media': 'Requesting microphone / camera…',
			'call.peer_busy': 'The other side is on another call',
			'call.declined_by_peer': 'Call declined',
			'call.canceled': 'Call canceled',
			'call.you_declined': 'You declined the call',
			'call.no_answer': 'No answer',
			'call.ended': 'Call ended',
			'call.someone': 'The other side',
			'call.peer_left_call': 'left, call ended',
			'call.no_peer': 'No other members in this room',
			'call.not_in_room': 'Join a room before starting a call',
			'call.already_in_call': 'You are already in a call',
			'call.unsupported': 'This browser does not support WebRTC calls',
			'call.security_not_ready': 'Peer security channel is not ready yet',
			'call.media_denied': 'Microphone / camera permission denied',
			'call.media_not_found': 'No microphone or camera found',
			'call.media_busy': 'Microphone / camera is used by another app',
			'call.media_failed': 'Unable to access microphone / camera',
			'call.video_unavailable_fallback': 'No camera found, switched to voice call',
			'call.connection_failed': 'Call connection failed',
			'call.connection_lost': 'Call connection lost',
			'call.network_unstable': 'Network unstable…',
			'call.host_cancelled': 'The caller cancelled the call',
			'call.connected_p2p': 'Direct P2P (end-to-end encrypted)',
			'call.sfu_switching': 'Switching to server relay…',
			'call.sfu_active': 'Server relay (server can see the media)',
			'call.sfu_fallback': 'Server relay unavailable, switched to direct P2P (more upload)',
			'call.mesh_crowded': 'Direct P2P with this many people uses a lot of upload and may stutter',
			'call.no_other_camera': 'No other camera to switch to',
			'call.camera_switch_failed': 'Failed to switch camera',
			'call.rejoin': 'Rejoin',
			'call.still_active': 'is still in a call',
			'call.rejoin_failed': 'Could not rejoin, ask the caller to invite you again',
			'call.rejoin_waiting': 'Rejoin requested, waiting for the caller to confirm…',
					// Help page
			'help.title': 'User Guide',
			'help.back_to_login': 'Back to Login',
			'help.usage_guide': 'User Guide',
			'help.what_is_nodecrypt': '🔐 What is NodeCrypt?',			'help.what_is_nodecrypt_desc': 'NodeCrypt is a true zero-knowledge end-to-end encrypted chat system. With a database-free architecture, all messages are encrypted locally on your device, and the server serves only as an encrypted data relay station, unable to access any of your plaintext content.',
			'help.how_to_start': '🚀 Quick Start',
			'help.step_username': 'Enter Username',
			'help.step_username_desc': 'Choose a display name for the room, can be any name you like',
			'help.step_node_name': 'Set Room Name',
			'help.step_node_name_desc': 'Unique identifier for the room, equivalent to room number',
			'help.step_password': 'Set Room Password',
			'help.step_password_desc': 'Used to distinguish different rooms while participating in encryption process to enhance security',
			'help.step_join': 'Click "Join Room"',
			'help.step_join_desc': 'System will automatically generate encryption keys and start secure chatting',
			'help.security_features': '🔑 Security Features',			'help.e2e_encryption': '🛡️ End-to-End Encryption',
			'help.e2e_encryption_desc': 'Uses AES-256 + ECDH encryption algorithm, messages can only be decrypted by you and the recipient',
			'help.password_enhanced_encryption': '🔐 Password Enhanced Encryption',
			'help.password_enhanced_encryption_desc': 'Room password directly participates in encryption key generation, providing additional security protection layer',
			'help.no_history': '🚫 Zero History Records',
			'help.no_history_desc': 'Messages are never stored on the server, so newcomers cannot read earlier chat; saving locally is optional and stays on your device.',
			'help.anonymous_communication': '🎭 Complete Anonymity',
			'help.anonymous_communication_desc': 'No account registration required, no personal information collected',
			'help.decentralized': '🌐 Decentralized',
			'help.decentralized_desc': 'Supports self-hosted deployment, server does not participate in encryption/decryption process',			'help.chat': '💬 Chatting',			'help.chat_entry': 'Sending messages',
			'help.chat_entry_desc': 'Enter sends, Shift+Enter breaks the line; when you scroll up a "jump to latest" button shows the number of new messages.',
			'help.chat_actions': 'Recall / quote / @mention',
			'help.chat_actions_desc': 'Long-press a bubble (right click on desktop) to copy, quote or recall. Recalls reach everyone and quotes of it turn into "message recalled". Type @ to pick a member: the mentioned message is highlighted and the room list shows a badge.',
			'help.chat_media': 'Images / video / GIF',
			'help.chat_media_desc': 'Images, GIFs (still animated) and short videos show right in the chat and open in place; larger files use the chunked transfer.',
			'help.chat_voice': 'Voice messages / audio',
			'help.chat_voice_desc': 'Tap the mic to record, tap again to send, or cancel on the recording bar. Audio files (mp3 / wav ...) also play right in the bubble.',
			'help.chat_private': 'Private chat',
			'help.chat_private_desc': 'Click a member on the right to open a private conversation. It is its own thread: never mixed into the room timeline, never counted as room history.',
			'help.calls': '📞 Voice / video calls',
			'help.calls_start': 'How to start',
			'help.calls_start_desc': 'Voice call and video call live behind the "+" next to the message box.',
			'help.calls_mode': 'Direct or relayed',
			'help.calls_mode_desc': 'With 2 people it is peer-to-peer (end-to-end encrypted); from 3 people it switches to a server relay, and the server can see the media there.',
			'help.calls_state': 'State badges',
			'help.calls_state_desc': 'Mute and camera-off show a badge on everyone\'s screens; turning the camera off shows the avatar instead.',
			'help.local': '💾 Local history, avatars and public rooms',
			'help.local_history': 'History',
			'help.local_history_desc': 'The clock button on the top-left opens "Room history": tapping an entry shows the local read-only copy (no connection), press "Enter room" to continue. Tabs switch between the room and each private chat.',
			'help.local_avatar': 'Custom avatar',
			'help.local_avatar_desc': 'Upload it in settings. It stays on this device and is only sent to people in the same room, inside the encrypted channel.',
			'help.public_rooms': 'Public rooms',
			'help.public_rooms_desc': 'The globe on the login page lists rooms that currently have people in them. Inside a room, "More -> Publish to home" lists it (with or without a password).',
			'help.privacy': '⚠️ Privacy boundaries',
			'help.privacy_desc': 'The server never sees message contents. Only two things are opt-in: publishing a room stores its name and description on the server, and link previews make this server fetch a URL\'s title and cover image once. Both can be turned off at any time.',
			'help.usage_tips': '💡 Usage Tips',
			'help.important_note': '⚠️ Important Note',
			'help.room_isolation_note': 'People using the same room name with different passwords cannot talk to each other: whoever joins later is told the password is wrong and sent back.',
			'help.tip_private_chat': 'Private Chat',
			'help.tip_private_chat_desc': 'Use complex room names and passwords, share only with specific people',
			'help.tip_group_chat': 'Group Chat',
			'help.tip_group_chat_desc': 'Use simple and memorable room names and passwords for easy multi-user joining',
			'help.tip_security_reminder': 'Security Reminder',
			'help.tip_security_reminder_desc': 'Both room name and password must be exactly the same to enter the same room',
			'help.tip_password_strategy': 'Password Strategy',
			'help.tip_password_strategy_desc': 'Recommend using strong passwords containing letters, numbers and symbols',
		}
	},
	zh: {
		code: 'zh',
		name: '中文',
		flag: '🇨🇳',
		translations: {
			// Meta tags for SEO
			'meta.description': 'NodeCrypt - 真正的端到端加密聊天系统，无数据库，所有消息本地加密，服务器仅做加密数据中转，支持 Cloudflare Workers、Docker、自托管和本地开发。',
			'meta.keywords': '端到端加密, 安全, 聊天, WebSocket, Cloudflare Workers, JavaScript, E2EE, 匿名通信, AES, ECDH, RSA, ChaCha20, 安全, 开源, NodeCrypt, shuaiplus',
			'meta.og_title': 'NodeCrypt - 端到端加密聊天系统',
			'meta.og_description': 'NodeCrypt 是一个端到端加密的开源聊天系统，所有加密解密均在客户端本地完成，服务器无法获取明文。支持多平台部署，安全、匿名、无历史消息。',
			'meta.twitter_title': 'NodeCrypt - 端到端加密聊天系统',
			'meta.twitter_description': 'NodeCrypt 是一个端到端加密的开源聊天系统，所有加密解密均在客户端本地完成，服务器无法获取明文。',
			
			// Login and main UI
			'ui.enter_node': '进入新的房间',
			'ui.username': '用户名',
			'ui.node_name': '房间名称',
			'ui.node_password': '房间密码',
			'ui.optional': '（可选）',
			'ui.enter': '确定',
			'ui.connecting': '连接中...',
			'ui.node_exists': '此房间已存在',
			'ui.name_taken': '这个昵称已经被占用了，换一个吧',
			'ui.has_password': '带密码',
			'ui.wrong_password': '密码错误',
			'ui.verifying': '正在验证房间…',
			'ui.show_password': '显示密码',
			'ui.hide_password': '隐藏密码',
			'ui.random_password': '随机生成强密码',
			'ui.connect_failed': '连接失败，检查一下房间名或网络',
			'ui.room_already_open': '这个房间已经开着了，已切换过去',
			'ui.room_name_open': '这个房间名已经开着了，换个名字或先退出',
			'ui.my_name': '我的名字',
			'ui.members': '在线成员',
			'ui.message': '消息',
			'ui.private_message_to': '私信给',
			'ui.me': '（我）',
			'ui.anonymous': '匿名用户',
			'ui.start_private_chat': '选择用户开始私信',
			'ui.recent_rooms': '最近进入',
			'ui.history': '历史房间',
			'ui.history_clear': '清空历史',
			'ui.history_clear_confirm': '确定清空全部历史房间记录？',
			'ui.history_empty': '还没有进入过任何房间',
			'ui.history_empty_hint': '进入房间后，聊天记录会保存在本机',
			'ui.me_prefix': '我：',
			'ui.recent_remove': '移除记录',
			'ui.messages_unit': '条',
			'ui.message_one_unit': '条',
			'ui.send_file': '发送文件',
			'ui.more_actions': '更多',
			'msg.quoted_recalled': '消息已撤回',
			'dir.only_active': '只显示当前有人在的房间',
			'call.video_call_short': '视频通话',
			'ui.history_room_tab': '房间',
			'ui.history_private_line': '与 {name} 的私聊 · {count} 条',
			'ui.history_viewer_private_empty': '还没有私聊消息',
			'ui.private_banner': '与 {name} 的私聊，房间其他人看不到',
			'ui.private_back': '返回房间',
			'ui.today': '今天',
			'ui.yesterday': '昨天',
			'ui.me_short': '我',
			'ui.image': '图片',
			'ui.file': '文件',
			'ui.cancel': '取消',
			'ui.save': '保存',
			'ui.quote_empty': '（无文字内容）',
			'ui.mention_title': '提醒谁',
			'ui.history_viewer_empty': '这条记录还没有消息',
			'ui.history_viewer_note': '这份记录只在本机，查看时不会连接房间',
			'ui.history_viewer_local': '仅本机可见',
			'ui.history_viewer_enter': '进入房间',
			'ui.history_viewer_delete': '删除记录',
			'ui.history_delete_confirm': '删除这条本地记录？只在你看得到的地方生效。',
			'msg.copy': '复制',
			'msg.quote': '引用',
			'msg.recall': '撤回',
			'msg.recalled': '消息已撤回',
			'dir.title': '公开房间',
			'dir.refresh': '刷新列表',
			'dir.loading': '正在加载…',
			'dir.empty': '还没有公开的房间',
			'dir.empty_hint': '进入房间后可以在「更多」里公开到主页',
			'dir.unavailable': '当前服务器没有开启房间目录',
			'dir.unavailable_hint': '可以照常输入房间名直接进入',
			'dir.online': '人在线',
			'dir.need_password': '需要密码',
			'dir.need_password_hint': '这个房间需要密码，输入后按确定进入',
			'dir.publish_menu': '公开到主页',
			'dir.publish_title': '公开到主页',
			'dir.publish_desc': '公开后其他人能在首页看到这个房间名；聊天内容依然只有房间成员能解密。',
			'dir.publish_check': '在首页「公开房间」里显示',
			'dir.publish_desc_label': '一句话简介（可选）',
			'dir.publish_desc_ph': '想聊点什么…',
			'dir.password_note': '这个房间有密码：公开后别人仍需要密码才能进入',
			'dir.no_password_note': '这个房间没有密码：公开后任何人都能进入',
			'dir.published': '已公开到主页',
			'dir.unpublished': '已从主页移除',
			'dir.publish_failed': '公开失败',
			'dir.publish_forbidden': '这个房间名已经被别人公开，无法修改',
			'dir.publish_offline': '服务器不支持房间目录，或网络不可用',
			'settings.avatar': '个人资料',
			'settings.avatar_hint': '头像只会发给同一个房间的人',
			'settings.avatar_upload': '上传头像',
			'settings.avatar_reset': '恢复默认',
			'settings.link_preview': '链接预览',
			'settings.link_preview_desc': '为消息里的链接抓取标题（该网址会发送到本站服务器）',
			'settings.cloud_history': '云端备份聊天记录',
			'settings.cloud_history_desc': '加密后存入 D1；本机记录为空时自动恢复',
			'call.mic_off': '已静音',
			'call.cam_off_short': '摄像头已关闭',
			'ui.just_now': '刚刚',
			'ui.minutes_ago': '分钟前',
			'ui.hours_ago': '小时前',
			'ui.days_ago': '天前',
			
			// Settings panel
			'settings.title': '设置',
			'settings.notification': '通知设置',
			'settings.theme': '主题设置',
			'settings.language': '语言设置',
			'settings.desktop_notifications': '桌面通知',
			'settings.sound_notifications': '声音通知',
			'settings.language_switch': '语言',
			'settings.chinese': '中文',
			'settings.english': 'English',
			
			// File upload and transfer
			'file.selected_files': '已选择的文件',
			'file.clear_all': '清空所有',
			'file.cancel': '取消',
			'file.send_files': '发送文件',			'file.sending': '发送中',
			'file.receiving': '接收中',
			'file.files': '个文件',
			'file.total': '总计',
			'file.files_selected': '选中 {count} 个文件，总计 {size}',
			'voice.title': '语音消息',
			'voice.audio_file': '音频文件',
			'voice.play': '播放',
			'voice.recording': '正在录音…',
			'voice.send': '发送',
			'voice.start': '发送语音消息',
			'voice.permission': '需要麦克风权限才能录音',
			'voice.unsupported': '当前浏览器不支持录音',
			'voice.too_short': '太短了，说久一点再发送',
			'file.inline_hint': '聊天里直接显示',
			'file.video_too_big': '超过内联上限，按文件发送',
			'file.upload_files': '上传文件',
			'file.attach_file': '附加文件',
			'file.no_password_required': '无需密码',
			'file.drag_drop': '拖拽文件到此处',
			'file.or': '或',
			'file.browse_files': '浏览文件',
			
			// Notifications and messages
			'notification.enabled': '通知已启用',
			'notification.alert_here': '您将在此处收到通知。',
			'notification.not_supported': '您的浏览器不支持通知功能。',
			'notification.allow_browser': '请在浏览器设置中允许通知。',
			'notification.image': '[图片]',
			'notification.private': '（私信）',
			
			// Actions and menu
			'action.share': '分享',
			'action.exit': '退出',
			'action.emoji': '表情',
			'action.settings': '设置',
			'action.back': '返回',
			'action.copied': '已复制到剪贴板！',
			'action.share_copied': '分享链接已复制！',
			'action.copy_failed': '复制失败，文本：',
			'action.copy_url_failed': '复制失败，链接：',
			'action.nothing_to_copy': '没有内容可复制',
			'action.copy_not_supported': '此环境不支持复制功能',
			'action.action_failed': '操作失败，请重试。',
			'action.cannot_share': '无法分享：',
					// System messages
			'system.security_warning': '⚠️ 此链接使用旧格式，房间数据未加密。',
			'system.file_send_failed': '文件发送失败：',
			'system.joined': '加入了对话',
			'system.left': '离开了对话',
			'system.secured': '已建立端到端安全连接',
			'system.private_message_failed': '无法发送私信给',
			'system.private_file_failed': '无法发送私密文件给',
			'system.user_not_connected': '用户可能未完全连接。',
			'system.send_failed': '发送失败：内容太大或连接已断开。',
			'system.cloud_uploading': '正在上传…',
			'system.cloud_upload_failed': '云端上传失败',
			'system.cloud_file_too_large': '文件超过云端上传上限',

			// 语音 / 视频通话（WebRTC）
			'call.audio_call': '语音通话',
			'call.video_call': '视频通话',
			'call.start_voice_call': '发起语音通话',
			'call.start_video_call': '发起视频通话',
			'call.start_failed': '发起通话失败，请重试',
			'call.signal_failed': '通话信令发送失败，请重试',

			'call.people_unit': ' 人',
			'call.waiting_members': '等待成员加入…',
			'call.calling_peers': '正在邀请成员…',
			'call.invite_hint': '邀请你加入通话',
			'call.invite_video_desc': '邀请你加入视频通话',
			'call.invite_audio_desc': '邀请你加入语音通话',
			'call.joining': '正在加入…',
			'call.join': '加入',
			'call.join_failed': '加入通话失败，请重试',
			'call.you_left': '已离开通话',
			'call.host_left': '主持人已结束通话',
			'call.public_call': '公开通话',
			'call.my_call': '我的通话',
			'call.me': '我',
			'call.public_toggle': '公开：房间内任何人都可以加入',
			'call.banner_suffix': '发起了',
			'call.start': '开始通话',
			'call.cancel': '取消',
			'call.room_full': '通话人数已满',
			'call.tile_failed': '连接中断',
			'call.tile_reconnecting': '重连中…',
			'call.select_members': '选择成员',
			'call.choose_peer_audio': '选择语音通话对象',
			'call.choose_peer_video': '选择视频通话对象',
			'call.calling_peer': '正在呼叫…',
			'call.incoming_hint': '来电',
			'call.connecting': '连接中…',
			'call.connected': '通话中',
			'call.accept': '接听',
			'call.decline': '拒绝',
			'call.mute': '静音',
			'call.unmute': '取消静音',
			'call.cam_on': '打开摄像头',
			'call.cam_off': '关闭摄像头',
			'call.hang_up': '挂断',
			'call.requesting_media': '正在获取麦克风/摄像头…',
			'call.peer_busy': '对方正在通话中',
			'call.declined_by_peer': '对方拒绝了通话',
			'call.canceled': '通话已取消',
			'call.you_declined': '已拒绝来电',
			'call.no_answer': '对方无应答',
			'call.ended': '通话结束',
			'call.someone': '对方',
			'call.peer_left_call': '已离开，通话结束',
			'call.no_peer': '房间里没有其他成员',
			'call.not_in_room': '请先进入房间再发起通话',
			'call.already_in_call': '当前已在通话中',
			'call.unsupported': '当前浏览器不支持 WebRTC 通话',
			'call.security_not_ready': '对方的安全通道尚未建立，请稍后再试',
			'call.media_denied': '麦克风/摄像头权限被拒绝',
			'call.media_not_found': '未找到麦克风/摄像头设备',
			'call.media_busy': '麦克风/摄像头被其他程序占用',
			'call.media_failed': '无法获取麦克风/摄像头',
			'call.video_unavailable_fallback': '未找到摄像头，已切换为语音通话',
			'call.connection_failed': '通话连接失败',
			'call.connection_lost': '通话中断',
			'call.network_unstable': '网络不稳定…',
			'call.host_cancelled': '对方已取消通话',
			'call.connected_p2p': '点对点直连（端到端加密）',
			'call.sfu_switching': '切换到服务器中转…',
			'call.sfu_active': '服务器中转（服务器可见音视频）',
			'call.sfu_fallback': '服务器中转不可用，已切换为点对点直连（上行会变大）',
			'call.mesh_crowded': '当前是点对点直连，人数较多时上行占用大，可能卡顿',
			'call.no_other_camera': '没有其他摄像头可切换',
			'call.camera_switch_failed': '切换摄像头失败',
			'call.rejoin': '重新加入',
			'call.still_active': '的通话仍在进行',
			'call.rejoin_failed': '重新加入失败，请让发起人重新邀请',
			'call.rejoin_waiting': '已请求重新加入，等待发起人确认…',
			
			// Help page
			'help.title': '使用说明',
			'help.back_to_login': '返回登录',
			'help.usage_guide': '使用说明',
			'help.what_is_nodecrypt': '🔐 什么是 NodeCrypt？',			'help.what_is_nodecrypt_desc': 'NodeCrypt 是一个真正的端到端加密聊天系统。采用无数据库架构，所有消息在您的设备上本地加密，服务器仅作为加密数据的中转站，无法获取您的任何明文内容。',
			'help.how_to_start': '🚀 快速开始',
			'help.step_username': '输入用户名',
			'help.step_username_desc': '选择一个在房间中显示的昵称，可以是任何您喜欢的名称',
			'help.step_node_name': '设置房间名',
			'help.step_node_name_desc': '房间的唯一标识符，相当于房间号',
			'help.step_password': '设置房间密码',
			'help.step_password_desc': '用于区分不同房间，同时参与加密过程，提升安全性',
			'help.step_join': '点击"加入房间"',
			'help.step_join_desc': '系统将自动生成加密密钥，开始安全聊天',
			'help.security_features': '🔑 安全特性',
			'help.e2e_encryption': '🛡️ 端到端加密',
			'help.e2e_encryption_desc': '使用 AES-256 + ECDH 加密算法，消息仅您和接收者可解密',
			'help.password_enhanced_encryption': '🔐 密码增强加密',
			'help.password_enhanced_encryption_desc': '房间密码直接参与加密密钥生成，提供额外的安全保护层',
			'help.no_history': '🚫 零历史记录',
			'help.no_history_desc': '服务器不保存消息，新加入的人看不到历史；本机可选保存，只在你自己的设备上。',
			'help.anonymous_communication': '🎭 完全匿名',
			'help.anonymous_communication_desc': '无需注册账户，不收集任何个人信息',
			'help.decentralized': '🌐 去中心化',
			'help.decentralized_desc': '支持自托管部署，服务器不参与加密解密过程',			'help.chat': '💬 聊天',
			'help.chat_entry': '发消息 / 回到最底部',
			'help.chat_entry_desc': '回车发送，Shift+回车换行；往上翻旧消息时右下角会出现「回到最底部」，并显示新消息条数。',
			'help.chat_actions': '撤回 / 引用 / @提醒',
			'help.chat_actions_desc': '长按气泡（电脑上右键）可以复制、引用或撤回；撤回会同步给所有人，引用它的地方变成「消息已撤回」。输入 @ 选择成员，被提醒的消息会高亮，房间列表也会打角标。',
			'help.chat_media': '图片 / 视频 / 动图',
			'help.chat_media_desc': '图片、GIF（保持动画）和小视频直接显示在聊天里，点开就能看；更大的文件走分片传输。',
			'help.chat_voice': '语音消息 / 音频',
			'help.chat_voice_desc': '点麦克风开始录音，再点一下发送，录音条上可以取消；mp3 / wav 等音频文件也会在气泡里直接播放。',
			'help.chat_private': '私聊',
			'help.chat_private_desc': '点右侧成员即可私聊。私聊是独立会话，不会和房间消息混在一起，也不占房间记录。',
			'help.calls': '📞 语音 / 视频通话',
			'help.calls_start': '怎么发起',
			'help.calls_start_desc': '输入框左边的「+」里有语音通话和视频通话。',
			'help.calls_mode': '直连还是中转',
			'help.calls_mode_desc': '2 人为点对点直连（端到端加密）；3 人以上自动切到服务器中转，此时服务器能看到音视频内容。',
			'help.calls_state': '状态图标',
			'help.calls_state_desc': '静音和关摄像头会在所有人的画面上显示图标；关掉摄像头后显示头像。',
			'help.local': '💾 本地记录、头像与公开房间',
			'help.local_history': '历史记录',
			'help.local_history_desc': '左上角时钟按钮打开「历史房间」：点一条先看本机只读副本（不会连接房间），要继续聊再点「进入房间」；里面有「房间 / @某人」标签。',
			'help.local_avatar': '自定义头像',
			'help.local_avatar_desc': '在设置里上传，只存在本机，进了房间才会通过加密通道发给同房间成员。',
			'help.public_rooms': '公开房间',
			'help.public_rooms_desc': '登录页左上角的地球图标列出当前有人在的房间；在房间里「更多 → 公开到主页」可以公开（可设密码，也可不设）。',
			'help.privacy': '⚠️ 隐私边界',
			'help.privacy_desc': '服务器始终看不到消息内容。只有两件事是你主动触发的：公开房间会把房间名和简介存到服务器；开启链接预览时，消息里的网址会被本站抓取一次标题和封面。两者都能随时关掉。',
			'help.usage_tips': '💡 使用技巧',
			'help.important_note': '⚠️ 重要提示',
			'help.room_isolation_note': '相同房间名但密码不同的人无法通信：后加入的一方会提示「密码错误」并退回。',
			'help.tip_private_chat': '私人对话',
			'help.tip_private_chat_desc': '使用复杂的房间名和密码，只分享给特定人员',
			'help.tip_group_chat': '群聊',
			'help.tip_group_chat_desc': '使用简单易记的房间名和密码，方便多人加入',
			'help.tip_security_reminder': '安全提醒',
			'help.tip_security_reminder_desc': '房间名和密码都需要完全一致才能进入同一个房间',
			'help.tip_password_strategy': '密码策略',
			'help.tip_password_strategy_desc': '建议使用包含字母、数字和符号的强密码',
		}
	}
};

// Current language
// 当前语言
let currentLanguage = 'en';

// Get translation for a key
// 获取翻译文本
export function t(key, fallback = key) {
	const lang = LANGUAGES[currentLanguage];
	if (lang && lang.translations && lang.translations[key]) {
		return lang.translations[key];
	}
	return fallback;
}

// Set current language
// 设置当前语言
export function setLanguage(langCode) {
	if (LANGUAGES[langCode]) {
		currentLanguage = langCode;
		// Update document language attribute
		// 更新文档语言属性
		document.documentElement.lang = langCode;
		
		// Update static HTML texts
		// 更新HTML中的静态文本
		updateStaticTexts();
		
		// Dispatch language change event for other components to listen
		// 派发语言变更事件供其他组件监听
		window.dispatchEvent(new CustomEvent('languageChange', { 
			detail: { language: langCode } 
		}));
	}
}

// Get current language
// 获取当前语言
export function getCurrentLanguage() {
	return currentLanguage;
}

// Get all available languages
// 获取所有可用语言
export function getAvailableLanguages() {
	return Object.keys(LANGUAGES).map(code => ({
		code,
		name: LANGUAGES[code].name,
		flag: LANGUAGES[code].flag
	}));
}

// Initialize i18n with settings
// 根据设置初始化国际化
export function initI18n(settings) {
	if (settings && settings.language) {
		setLanguage(settings.language);
	} else {
		// Auto-detect browser language
		// 自动检测浏览器语言
		const browserLang = detectBrowserLanguage();
		setLanguage(browserLang);
	}
}

// Detect browser language and return supported language code
// 检测浏览器语言并返回支持的语言代码
function detectBrowserLanguage() {
	const navigatorLang = navigator.language || navigator.userLanguage || 'en';
	
	// Extract language code (e.g., 'zh-CN' -> 'zh', 'en-US' -> 'en')
	const langCode = navigatorLang.split('-')[0].toLowerCase();
	
	// Check if we support this language
	if (LANGUAGES[langCode]) {
		return langCode;
	}
	
	// Default fallback to English
	return 'en';
}

// Update static HTML text elements
// 更新HTML中的静态文本元素
export function updateStaticTexts() {
	// 如果DOM还没准备好，等待DOM准备好再更新
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', () => updateStaticTexts());
		return;
	}
	
	// Update login title
	const loginTitle = document.getElementById('login-title');
	if (loginTitle) {
		loginTitle.textContent = t('ui.enter_node', 'Enter a Room');
	}
		// Update login form content with new translations
	const loginFormContainer = document.getElementById('login-form');
	if (loginFormContainer) {
		// Use a custom event to trigger form regeneration instead of dynamic import
		// 使用自定义事件触发表单重新生成，而不是动态导入
		window.dispatchEvent(new CustomEvent('regenerateLoginForm'));
	}
	
	// Update sidebar username label
	const sidebarUsername = document.getElementById('sidebar-username');
	if (sidebarUsername) {
		// Use a custom event to update sidebar username instead of dynamic import
		// 使用自定义事件更新侧边栏用户名，而不是动态导入
		window.dispatchEvent(new CustomEvent('updateSidebarUsername'));
	}
	// Update "Enter a Room" text in sidebar
	const joinRoomText = document.getElementById('join-room-text');
	if (joinRoomText) {
		joinRoomText.textContent = t('ui.enter_node', 'Enter a Room');
	}
	
	// Update Members title in rightbar
	const membersTitle = document.getElementById('members-title');
	if (membersTitle) {
		membersTitle.textContent = t('ui.members', 'Members');
	}
	
	// Update settings title
	const settingsTitle = document.getElementById('settings-title');
	if (settingsTitle) {
		settingsTitle.textContent = t('settings.title', 'Settings');
	}
	
	// Update message placeholder
	const messagePlaceholder = document.querySelector('.input-field-placeholder');
	if (messagePlaceholder) {
		messagePlaceholder.textContent = t('ui.message', 'Message');
	}
	
	// Update attach button title
	const attachBtn = document.querySelector('.chat-attach-btn');
	if (attachBtn) {
		attachBtn.title = t('file.attach_file', 'Attach file');
	}
	
	// Update emoji button title
	const emojiBtn = document.querySelector('.chat-emoji-btn');
	if (emojiBtn) {
		emojiBtn.title = t('action.emoji', 'Emoji');
	}
		// Update settings button title
	const settingsBtn = document.getElementById('settings-btn');
	if (settingsBtn) {
		settingsBtn.title = t('action.settings', 'Settings');
		settingsBtn.setAttribute('aria-label', t('action.settings', 'Settings'));
	}
		// Update back button title
	const backBtn = document.getElementById('settings-back-btn');
	if (backBtn) {
		backBtn.title = t('action.back', 'Back');
		backBtn.setAttribute('aria-label', t('action.back', 'Back'));
	}
	
	// Update all elements with data-i18n attribute
	// 更新所有具有data-i18n属性的元素
	const i18nElements = document.querySelectorAll('[data-i18n]');
	i18nElements.forEach(element => {
		const key = element.getAttribute('data-i18n');
		if (key) {
			element.textContent = t(key, element.textContent || key);
		}
	});
	
	// Update all elements with data-i18n-title attribute
	// 更新所有具有data-i18n-title属性的元素
	const i18nTitleElements = document.querySelectorAll('[data-i18n-title]');
	i18nTitleElements.forEach(element => {
		const key = element.getAttribute('data-i18n-title');
		if (key) {
			element.title = t(key, element.title || key);
		}
	});
	
	// Update meta tags
	// 更新meta标签
	updateMetaTags();
}

// Update meta tags with current language
// 使用当前语言更新meta标签
function updateMetaTags() {
	// Update description meta tag
	const metaDescription = document.querySelector('meta[name="description"]');
	if (metaDescription) {
		metaDescription.content = t('meta.description', metaDescription.content);
	}
	
	// Update keywords meta tag
	const metaKeywords = document.querySelector('meta[name="keywords"]');
	if (metaKeywords) {
		metaKeywords.content = t('meta.keywords', metaKeywords.content);
	}
	
	// Update og:title meta tag
	const metaOgTitle = document.querySelector('meta[property="og:title"]');
	if (metaOgTitle) {
		metaOgTitle.content = t('meta.og_title', metaOgTitle.content);
	}
	
	// Update og:description meta tag
	const metaOgDescription = document.querySelector('meta[property="og:description"]');
	if (metaOgDescription) {
		metaOgDescription.content = t('meta.og_description', metaOgDescription.content);
	}
	
	// Update twitter:title meta tag
	const metaTwitterTitle = document.querySelector('meta[name="twitter:title"]');
	if (metaTwitterTitle) {
		metaTwitterTitle.content = t('meta.twitter_title', metaTwitterTitle.content);
	}
	
	// Update twitter:description meta tag
	const metaTwitterDescription = document.querySelector('meta[name="twitter:description"]');
	if (metaTwitterDescription) {
		metaTwitterDescription.content = t('meta.twitter_description', metaTwitterDescription.content);
	}
}
