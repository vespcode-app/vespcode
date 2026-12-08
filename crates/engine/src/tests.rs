use std::sync::{Arc, Mutex};
use std::time::Duration;

use vespcode_harness::mock::{Mock, Seen, Step, echo};
use vespcode_harness::{HarnessError, RunCommand};
use vespcode_proto::{
    AgentEvent, ChatConfig, ChatsUpdate, DoneStatus, HandoffMode, HandoffStatus, HarnessId, InputResponse, MessagePart,
    MessageStatus, MessagesUpdate,
};
use vespcode_store::Store;

use super::*;

/// An engine over `mock`, with text runs on for the uses `text_model` names.
fn engine_with(
    mock: Mock,
    idle: Duration,
    text_model: impl Fn(TextUse) -> Option<TextModel> + Send + Sync + 'static,
) -> (tempfile::TempDir, Engine, Arc<Seen>) {
    let dir = tempfile::tempdir().unwrap();
    let seen = mock.seen();
    let hooks = Hooks {
        harnesses: vec![Arc::new(mock)],
        text_model: Box::new(text_model),
        idle: Box::new(move || idle),
        worktrees: Box::new(WorktreeOptions::default),
        checkpoints: dir.path().join("checkpoints"),
    };
    let engine = Engine::new(Store::open(dir.path()).unwrap(), hooks);
    (dir, engine, seen)
}

/// Turns echo their prompts; text runs are off.
fn engine(idle: Duration) -> (tempfile::TempDir, Engine, Arc<Seen>) {
    engine_with(Mock::new(), idle, |_| None)
}

/// With titles on, the text runs answering `title`.
fn engine_titled(idle: Duration, title: &str) -> (tempfile::TempDir, Engine, Arc<Seen>) {
    engine_with(Mock::new().text(title), idle, |_| Some(claude_text()))
}

/// Text runs on Claude's default model.
fn claude_text() -> TextModel {
    TextModel {
        harness: HarnessId::Claude,
        model: String::new(),
    }
}

/// Collects a watcher's updates.
fn collect<T: Send + 'static>() -> (Arc<Mutex<Vec<T>>>, impl Fn(T) -> bool + Send + Sync + 'static) {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = {
        let seen = seen.clone();
        move |update| {
            seen.lock().unwrap().push(update);
            true
        }
    };
    (seen, sink)
}

/// Waits for the chat's turn to end.
async fn settle(engine: &Engine, chat_id: &str) {
    for _ in 0..200 {
        let working = engine
            .state()
            .runs
            .get(chat_id)
            .is_some_and(|live| live.turn.is_some());
        if !working {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("the turn never ended");
}

fn reply_text(engine: &Engine, chat_id: &str) -> String {
    let messages = engine.store().messages(chat_id).unwrap();
    let last = messages.last().unwrap();
    assert_eq!(last.status, Some(MessageStatus::Complete));
    match &last.parts[0] {
        MessagePart::Text { text, .. } => text.clone(),
        other => panic!("{other:?}"),
    }
}

/// The text of message `index`, a finished reply.
fn reply_at(engine: &Engine, chat_id: &str, index: usize) -> String {
    let messages = engine.store().messages(chat_id).unwrap();
    assert_eq!(messages[index].status, Some(MessageStatus::Complete));
    match &messages[index].parts[..] {
        [.., MessagePart::Text { text, .. }] => text.clone(),
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn turns_stream_to_watchers_and_share_one_run() {
    let (_dir, engine, seen) = engine(Duration::from_secs(60));
    let (chats, sink) = collect();
    engine.watch_chats(sink).unwrap();
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    let (updates, sink) = collect();
    engine.watch_messages(&chat.id, sink).unwrap();

    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    // One turn at a time (the test runtime is single-threaded: nothing ran
    // yet): this one waits in the queue, and goes once "one" ends.
    engine.send(&chat.id, "early".into(), Vec::new()).unwrap();
    assert_eq!(queued(&engine, &chat.id), ["early"]);
    settle(&engine, &chat.id).await;
    assert!(queued(&engine, &chat.id).is_empty());
    assert_eq!(reply_text(&engine, &chat.id), "echo: early");
    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;

    assert_eq!(seen.runs().len(), 1, "one run serves every turn");
    assert_eq!(reply_text(&engine, &chat.id), "echo: two");
    assert_eq!(engine.store().messages(&chat.id).unwrap().len(), 6);
    let chat = engine.store().chat(&chat.id).unwrap().unwrap();
    assert_eq!(chat.session_id.as_deref(), Some("s1"));

    let updates = updates.lock().unwrap();
    assert!(matches!(&updates[0], MessagesUpdate::Snapshot { messages } if messages.is_empty()));
    assert!(updates.iter().any(|u| matches!(
        u,
        MessagesUpdate::Events { events, .. }
            if events.iter().any(|e| matches!(e, AgentEvent::TextDelta { text } if text == "echo: one"))
    )));
    let chats = chats.lock().unwrap();
    let working = |w: bool| {
        chats
            .iter()
            .any(|u| matches!(u, ChatsUpdate::Session { session } if session.chat_id == chat.id && session.working == w))
    };
    assert!(working(true) && working(false));
}

/// The chat's queued prompts.
fn queued(engine: &Engine, chat_id: &str) -> Vec<String> {
    engine
        .state()
        .sessions
        .get(chat_id)
        .map(|s| s.queued.iter().map(|q| q.prompt.clone()).collect())
        .unwrap_or_default()
}

/// Turns that wait to be ended: each echoes its prompt once answered (or
/// ends when interrupted).
fn held_engine() -> (tempfile::TempDir, Engine, Arc<Seen>) {
    let held = Mock::new().script(|turn| vec![Step::Wait, Step::text(format!("echo: {}", turn.prompt))]);
    engine_with(held, Duration::from_secs(60), |_| None)
}

fn approve() -> InputResponse {
    InputResponse::Approval {
        decision: vespcode_proto::ApprovalDecision::Allow,
    }
}

#[tokio::test]
async fn a_stop_holds_the_queue_until_the_users_next_turn_ends() {
    let (_dir, engine, _) = held_engine();
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    engine.send(&chat.id, "later".into(), Vec::new()).unwrap();
    engine.interrupt(&chat.id);
    settle(&engine, &chat.id).await;
    assert_eq!(queued(&engine, &chat.id), ["later"], "held after the stop");
    assert!(engine.state().sessions[&chat.id].held);

    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    engine.answer(&chat.id, "r", approve()).unwrap();
    // "two" ends: the hold lifts and "later" goes.
    until(|| queued(&engine, &chat.id).is_empty()).await;
    assert!(engine.state().working(&chat.id));
    assert_eq!(reply_at(&engine, &chat.id, 3), "echo: two");
    engine.answer(&chat.id, "r", approve()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(reply_at(&engine, &chat.id, 5), "echo: later");
}

#[tokio::test]
async fn stopping_an_unanswered_turn_takes_its_prompt_back() {
    // "wait" thinks and waits; "answer" answers and waits.
    let mock = Mock::new().script(|turn| {
        let thinking = || Step::Emit(AgentEvent::ReasoningDelta { text: "hm".into() });
        let session = Step::Emit(AgentEvent::SessionStarted { session_id: format!("s{}", turn.run) });
        match turn.prompt.as_str() {
            "wait" => vec![session, thinking(), Step::Wait],
            "answer" => vec![session, thinking(), Step::text("so"), Step::Wait],
            _ => [vec![session], echo(turn)].concat(),
        }
    });
    let (_dir, engine, seen) = engine_with(mock, Duration::from_secs(60), |_| None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    let (updates, sink) = collect();
    engine.watch_messages(&chat.id, sink).unwrap();
    let parts = |n: usize| {
        let state = engine.state();
        state.runs[&chat.id].turn.as_ref().is_some_and(|t| t.assistant.parts.len() == n)
    };

    // The chat's first: it's as new, and the agent starts over.
    engine.send(&chat.id, "wait".into(), Vec::new()).unwrap();
    until(|| parts(1)).await;
    let taken = engine.stop(&chat.id).await.unwrap();
    assert_eq!(taken.prompt, "wait");
    assert!(engine.store().messages(&chat.id).unwrap().is_empty());
    let saved = engine.store().chat(&chat.id).unwrap().unwrap();
    assert_eq!((saved.session_id, saved.last_message_at), (None, None));
    assert!(!engine.any_live());
    assert!(
        matches!(updates.lock().unwrap().last(), Some(MessagesUpdate::Removed { message_ids }) if message_ids.len() == 2)
    );
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(reply_text(&engine, &chat.id), "echo: one");
    let runs = seen.runs();
    assert_eq!((runs.len(), runs[1].resume.as_deref(), runs[1].prompt.as_str()), (2, None, "one"));
    let before = engine.store().messages(&chat.id).unwrap();

    // A later one: the session goes on, and its agent is told, once.
    engine.send(&chat.id, "wait".into(), Vec::new()).unwrap();
    until(|| parts(1)).await;
    assert!(engine.stop(&chat.id).await.is_some());
    assert_eq!(engine.store().messages(&chat.id).unwrap(), before);
    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    let told = reply_text(&engine, &chat.id);
    assert!(told.contains("took it back") && told.ends_with("two"), "{told}");
    engine.send(&chat.id, "three".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(reply_text(&engine, &chat.id), "echo: three");
    assert_eq!(seen.runs().len(), 2);

    // Answered: it stays, stopped.
    engine.send(&chat.id, "answer".into(), Vec::new()).unwrap();
    until(|| parts(2)).await;
    assert!(engine.stop(&chat.id).await.is_none());
    settle(&engine, &chat.id).await;
    let messages = engine.store().messages(&chat.id).unwrap();
    assert_eq!(messages.last().unwrap().status, Some(MessageStatus::Aborted));
    assert_eq!(messages.len(), 8);
}

#[tokio::test]
async fn a_turn_answered_as_its_stopped_stays() {
    // Nothing yet as it's stopped, but the answer is already on its way.
    let mock = Mock::new().script(|_| {
        vec![Step::text("so"), Step::Wait]
    });
    let (_dir, engine, _) = engine_with(mock, Duration::from_secs(60), |_| None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    assert!(engine.stop(&chat.id).await.is_none());
    settle(&engine, &chat.id).await;
    assert_eq!(engine.store().messages(&chat.id).unwrap().len(), 2);
}

#[tokio::test]
async fn send_now_stops_the_turn_and_jumps_the_queue() {
    let (_dir, engine, _) = held_engine();
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    engine.send(&chat.id, "a".into(), Vec::new()).unwrap();
    engine.send(&chat.id, "b".into(), Vec::new()).unwrap();
    engine.send(&chat.id, "c".into(), Vec::new()).unwrap();
    let id = engine.state().sessions[&chat.id].queued[1].id.clone();
    engine.send_queued_now(&chat.id, &id).unwrap();
    // "one" is stopped and "b" runs now, ahead of "a".
    until(|| queued(&engine, &chat.id) == ["a", "c"]).await;
    let messages = engine.store().messages(&chat.id).unwrap();
    assert!(matches!(&messages[2].parts[0], MessagePart::Text { text, .. } if text == "b"));

    let last = engine.state().sessions[&chat.id].queued[1].id.clone();
    assert!(engine.cancel_queued(&chat.id, &last));
    assert_eq!(queued(&engine, &chat.id), ["a"]);
    // Dropped, or sent: no longer there to take back.
    assert!(!engine.cancel_queued(&chat.id, &last));
    assert!(!engine.cancel_queued(&chat.id, &id));
}

/// The first turn calls tools `t1` and `t2` and waits; each answer finishes
/// the next of them, and then it waits to be stopped. Later turns echo.
fn tool_script(turn: &vespcode_harness::mock::Turn) -> Vec<Step> {
    if turn.turn > 1 {
        return echo(turn);
    }
    let call = |id: &str| {
        Step::Emit(AgentEvent::ToolCall {
            id: id.into(),
            call: vespcode_proto::ToolCall::Exec { command: "ls".into(), description: None },
        })
    };
    let result = |id: &str| {
        Step::Emit(AgentEvent::ToolResult {
            id: id.into(),
            is_error: false,
            output: None,
        })
    };
    vec![call("t1"), call("t2"), Step::Wait, result("t1"), Step::Wait, result("t2"), Step::Wait]
}

#[tokio::test]
async fn after_tool_stops_the_turn_once_its_tool_calls_finish() {
    let (_dir, engine, _) = engine_with(Mock::new().script(tool_script), Duration::from_secs(60), |_| None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    engine.send(&chat.id, "later".into(), Vec::new()).unwrap();
    engine
        .send_with(&chat.id, "steer".into(), Vec::new(), SendMode::AfterTool)
        .unwrap();
    until(|| {
        engine.state().runs[&chat.id]
            .turn
            .as_ref()
            .is_some_and(|t| t.assistant.parts.len() == 2)
    })
    .await;

    // "t1" finishes but "t2" still runs: the turn goes on.
    engine.answer(&chat.id, "r", approve()).unwrap();
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert_eq!(queued(&engine, &chat.id), ["later", "steer"]);
    assert!(engine.state().working(&chat.id));

    // "t2" finishes: the turn stops and "steer" goes, ahead of "later".
    engine.answer(&chat.id, "r", approve()).unwrap();
    until(|| queued(&engine, &chat.id).is_empty()).await;
    settle(&engine, &chat.id).await;
    let messages = engine.store().messages(&chat.id).unwrap();
    assert!(matches!(&messages[2].parts[0], MessagePart::Text { text, .. } if text == "steer"));
    assert_eq!(reply_at(&engine, &chat.id, 3), "echo: steer");
    assert_eq!(reply_at(&engine, &chat.id, 5), "echo: later");
}

/// Waits until `done` holds.
async fn until(done: impl Fn() -> bool) {
    for _ in 0..200 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("never happened");
}

#[tokio::test]
async fn approving_a_plan_leaves_plan_mode_and_modes_switch_in_place() {
    let (_dir, engine, seen) = held_engine();
    let config = ChatConfig {
        plan: true,
        ..ChatConfig::default()
    };
    let chat = engine.create_chat("/a".into(), config.clone()).unwrap();
    engine.send(&chat.id, "plan it".into(), Vec::new()).unwrap();
    let supervised = ChatConfig {
        access: vespcode_proto::AccessMode::Supervised,
        ..config
    };
    engine.set_config(&chat.id, supervised).unwrap();
    assert!(engine.any_live(), "a mode change keeps the run");
    engine
        .answer(
            &chat.id,
            "plan",
            InputResponse::Plan {
                approve: true,
                feedback: None,
            },
        )
        .unwrap();
    settle(&engine, &chat.id).await;
    let chat = engine.store().chat(&chat.id).unwrap().unwrap();
    assert!(!chat.config.plan);
    assert!(seen.commands().contains(&RunCommand::SetModes {
        access: vespcode_proto::AccessMode::Supervised,
        plan: true
    }));
}

#[tokio::test]
async fn an_idle_run_closes_and_the_next_prompt_resumes_it() {
    let (_dir, engine, seen) = engine(Duration::from_millis(30));
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(!engine.any_live(), "closed once idle");

    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    let requests = seen.runs();
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[1].resume.as_deref(), Some("s1"));
    assert_eq!(requests[1].cwd, "/a");
    assert_eq!(reply_text(&engine, &chat.id), "echo: two");
}

#[tokio::test]
async fn a_warm_run_takes_the_chats_next_prompt() {
    let (dir, engine, seen) = engine(Duration::from_secs(60));
    let cwd = dir.path().to_string_lossy().into_owned();
    let chat = engine.create_chat(cwd.clone(), ChatConfig::default()).unwrap();
    engine.warm(&chat.id).unwrap();
    engine.warm(&chat.id).unwrap();
    assert_eq!(seen.runs().len(), 1, "warmed once");
    assert!(!engine.state().working(&chat.id), "no turn yet");

    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(seen.runs().len(), 1, "the warm run took it");
    assert_eq!(reply_text(&engine, &chat.id), "echo: one");
    assert!(engine.state().warm.leases.is_empty(), "off lease once used");
    assert_eq!(seen.runs()[0].cwd, cwd);
}

#[tokio::test(start_paused = true)]
async fn an_unused_warm_run_closes_when_its_lease_is_up() {
    let (dir, engine, _) = engine(Duration::from_secs(600));
    let cwd = dir.path().to_string_lossy().into_owned();
    let chat = engine.create_chat(cwd.clone(), ChatConfig::default()).unwrap();
    engine.warm(&chat.id).unwrap();
    tokio::time::sleep(warm::LEASE - Duration::from_secs(10)).await;
    engine.warm(&chat.id).unwrap();
    tokio::time::sleep(Duration::from_secs(20)).await;
    assert!(engine.any_live(), "renewed");
    tokio::time::sleep(warm::LEASE).await;
    assert!(!engine.any_live(), "lapsed");

    engine.warm_new(&cwd, &ChatConfig::default());
    assert!(engine.any_live());
    tokio::time::sleep(warm::LEASE + Duration::from_secs(1)).await;
    assert!(!engine.any_live(), "the spare lapsed too");
}

#[tokio::test]
async fn a_new_chat_takes_the_spare_that_fits_it() {
    let (dir, engine, seen) = engine(Duration::from_secs(60));
    let cwd = dir.path().to_string_lossy().into_owned();
    engine.warm_new(&cwd, &ChatConfig::default());
    engine.warm_new(&cwd, &ChatConfig::default());
    assert_eq!(seen.runs().len(), 1, "warmed once");
    let mcp = McpServer {
        name: "vespcode".into(),
        command: "/opt/vespcode".into(),
        ..McpServer::default()
    };
    engine.set_mcp(Some(mcp.clone()));

    // Plan mode switches in place, so it still fits.
    let config = ChatConfig {
        plan: true,
        ..ChatConfig::default()
    };
    let chat = engine.create_chat(cwd.clone(), config).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(seen.runs().len(), 1, "the spare took it");
    assert_eq!(reply_text(&engine, &chat.id), "echo: one");
    let commands = seen.commands();
    assert!(commands.contains(&RunCommand::SetMcp(Some(mcp.for_chat(&chat.id)))), "{commands:?}");
    assert!(commands.contains(&RunCommand::SetModes {
        access: config_access(),
        plan: true
    }));
    assert!(engine.state().warm.spare.is_none());

    // One on another model doesn't fit: the next chat starts its own.
    engine.warm_new(&cwd, &ChatConfig::default());
    let other = ChatConfig {
        model: Some("other".into()),
        ..ChatConfig::default()
    };
    let chat = engine.create_chat(cwd, other).unwrap();
    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(seen.runs().len(), 3);
    assert!(engine.state().warm.spare.is_some(), "kept for a chat it fits");
}

fn config_access() -> vespcode_proto::AccessMode {
    ChatConfig::default().access
}

#[tokio::test]
async fn a_run_that_cant_start_ends_the_turn_with_its_error() {
    let broken = Mock::new().failing(|| HarnessError::NotInstalled("claude"));
    let (_dir, engine, _) = engine_with(broken, Duration::from_secs(60), |_| None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "hi".into(), Vec::new()).unwrap();
    let messages = engine.store().messages(&chat.id).unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[1].status, Some(MessageStatus::Complete));
    assert!(matches!(&messages[1].parts[0], MessagePart::Error { message, .. } if message.contains("claude")));
    assert!(!engine.any_live());
}

#[tokio::test]
async fn chats_rename_pin_archive_and_delete() {
    let (_dir, engine, _) = engine(Duration::from_secs(60));
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    assert_eq!(
        engine.rename(&chat.id, Some("  Mine ".into())).unwrap().title.as_deref(),
        Some("Mine")
    );
    assert_eq!(engine.rename(&chat.id, Some(" ".into())).unwrap().title, None);
    assert!(engine.set_pinned(&chat.id, true).unwrap().pinned_at.is_some());
    let archived = engine.set_archived(&chat.id, true).unwrap();
    assert!(archived.archived && archived.pinned_at.is_none());

    engine.send(&chat.id, "hi".into(), Vec::new()).unwrap();
    let (chats, sink) = collect();
    engine.watch_chats(sink).unwrap();
    engine.delete_chat(&chat.id).unwrap();
    assert!(engine.store().chats().unwrap().is_empty());
    assert!(!engine.any_live());
    assert_eq!(
        chats.lock().unwrap().last(),
        Some(&ChatsUpdate::Removed { id: chat.id })
    );
}

/// Waits for the chat to get a title.
async fn titled(engine: &Engine, chat_id: &str) -> Option<String> {
    for _ in 0..200 {
        let chat = engine.store().chat(chat_id).unwrap().unwrap();
        if chat.title.is_some() {
            return chat.title;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    None
}

#[tokio::test]
async fn the_first_prompt_names_the_chat() {
    let (_dir, engine, _) = engine_titled(Duration::from_secs(60), "\"Echo The Prompt\"\n");
    let (chats, sink) = collect();
    engine.watch_chats(sink).unwrap();
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "say it back".into(), Vec::new()).unwrap();
    assert_eq!(titled(&engine, &chat.id).await.as_deref(), Some("Echo The Prompt"));
    assert!(chats.lock().unwrap().iter().any(|u| matches!(
        u,
        ChatsUpdate::Upsert { chat } if chat.title.as_deref() == Some("Echo The Prompt")
    )));

    // Renamed, it keeps the user's title.
    settle(&engine, &chat.id).await;
    engine.rename(&chat.id, Some("Mine".into())).unwrap();
    engine.send(&chat.id, "again".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert_eq!(titled(&engine, &chat.id).await.as_deref(), Some("Mine"));
}

#[tokio::test]
async fn without_titles_the_prompts_first_words_stand_in() {
    let (_dir, engine, _) = engine(Duration::from_secs(60));
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine
        .send(&chat.id, "please fix the login flow on the settings page".into(), Vec::new())
        .unwrap();
    assert_eq!(
        titled(&engine, &chat.id).await.as_deref(),
        Some("please fix the login flow on the")
    );
}

fn haiku() -> ChatConfig {
    ChatConfig {
        model: Some("claude-haiku-5-5".into()),
        ..ChatConfig::default()
    }
}

#[tokio::test]
async fn a_new_config_restarts_the_run_and_resumes_the_session() {
    let (_dir, engine, seen) = engine(Duration::from_secs(60));
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert!(engine.any_live());

    assert_eq!(engine.set_config(&chat.id, haiku()).unwrap().config, haiku());
    assert!(!engine.any_live(), "an idle run closes at once");
    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;

    let requests = seen.runs();
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[1].config, haiku());
    assert_eq!(requests[1].resume.as_deref(), Some("s1"));
}

#[tokio::test]
async fn a_config_changed_mid_turn_applies_from_the_next_prompt() {
    let (_dir, engine, seen) = engine(Duration::from_secs(60));
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    engine.set_config(&chat.id, haiku()).unwrap();
    assert!(engine.any_live(), "the running turn goes on");
    settle(&engine, &chat.id).await;
    assert_eq!(reply_text(&engine, &chat.id), "echo: one");
    assert!(!engine.any_live(), "closed once it ended");

    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(seen.runs()[1].config, haiku());
}

#[tokio::test]
async fn a_new_config_waits_for_background_work_and_a_prompt_is_refused_meanwhile() {
    let mock = Mock::new().script(|turn| {
        vec![
            Step::Emit(AgentEvent::BackgroundTasks {
                tasks: vec![vespcode_proto::BackgroundTask {
                    id: "b1".into(),
                    kind: vespcode_proto::BackgroundTaskKind::Shell,
                    description: "dev server".into(),
                    tool_call_id: None,
                    agent_type: None,
                    output_file: None,
                }],
            }),
            Step::text(format!("echo: {}", turn.prompt)),
        ]
    });
    let (_dir, engine, seen) = engine_with(mock, Duration::from_secs(60), |_| None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;

    engine.set_config(&chat.id, haiku()).unwrap();
    assert!(engine.any_live(), "closing it would end the work");
    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert!(engine.any_live());
    assert_eq!(seen.runs().len(), 1, "no new run while the work goes on");
    let messages = engine.store().messages(&chat.id).unwrap();
    assert!(
        matches!(&messages.last().unwrap().parts[..], [MessagePart::Error { message, .. }] if message.contains("Background work")),
        "the prompt was refused"
    );
}

#[tokio::test]
async fn a_background_subagent_reports_into_the_reply_that_spawned_it() {
    // The first turn launches a subagent in the background; it reports
    // during the second.
    let mock = Mock::new().script(|turn| {
        let inner = |event| {
            Step::Emit(AgentEvent::Subagent {
                parent_tool_id: "s1".into(),
                event: Box::new(event),
            })
        };
        if turn.turn > 1 {
            return vec![
                Step::text("second"),
                inner(AgentEvent::TextDelta { text: "found it".into() }),
                inner(AgentEvent::Done { status: DoneStatus::Completed }),
            ];
        }
        let call = vespcode_proto::ToolCall::Subagent {
            description: "scan".into(),
            model: None,
            prompt: None,
            agent: None,
        };
        vec![
            Step::Emit(AgentEvent::ToolCall { id: "s1".into(), call }),
            Step::Emit(AgentEvent::ToolResult {
                id: "s1".into(),
                is_error: false,
                output: Some("Async agent launched".into()),
            }),
        ]
    });
    let (_dir, engine, _) = engine_with(mock, Duration::from_secs(60), |_| None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;

    let messages = engine.store().messages(&chat.id).unwrap();
    assert!(matches!(
        &messages[1].parts[0],
        MessagePart::Tool { subagent: Some(vespcode_proto::SubagentStatus::Done), thread, .. } if thread.len() == 1
    ), "{:?}", messages[1].parts);
    assert!(matches!(&messages[3].parts[..], [MessagePart::Text { text, .. }] if text == "second"));
}

/// Runs git in `cwd`; false when it failed (or isn't installed).
fn git(cwd: &std::path::Path, args: &[&str]) -> bool {
    std::process::Command::new("git")
        .args(args)
        .current_dir(cwd)
        .output()
        .is_ok_and(|o| o.status.success())
}

#[tokio::test]
async fn a_worktree_chat_runs_in_its_worktree_and_takes_it_when_deleted() {
    let project = tempfile::tempdir().unwrap();
    let path = project.path();
    let ready = [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "test@example.com"],
        &["config", "user.name", "Test"],
        &["config", "commit.gpgsign", "false"],
        &["commit", "-q", "--allow-empty", "-m", "first"],
    ]
    .iter()
    .all(|args| git(path, args));
    if !ready {
        return;
    }
    let worktrees = tempfile::tempdir().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let options = WorktreeOptions {
        dir: worktrees.path().to_path_buf(),
        semantic: true,
        prefix: String::new(),
        delete_branch: true,
    };
    let mock = Mock::new().text("fix/login-redirect");
    let seen = mock.seen();
    let hooks = Hooks {
        harnesses: vec![Arc::new(mock)],
        // Only branch names; titles are off.
        text_model: Box::new(|kind| (kind == TextUse::Branch).then(claude_text)),
        idle: Box::new(|| Duration::from_secs(60)),
        worktrees: Box::new(move || options.clone()),
        checkpoints: dir.path().join("checkpoints"),
    };
    let engine = Engine::new(Store::open(dir.path()).unwrap(), hooks);

    let steps = Mutex::new(Vec::new());
    let new = NewWorktree {
        base: None,
        hint: Some("Fix the login redirect".into()),
    };
    let cwd = path.to_string_lossy().into_owned();
    let chat = engine
        .create_chat_in_worktree(cwd, ChatConfig::default(), new, |s| steps.lock().unwrap().push(s))
        .await
        .unwrap();
    assert_eq!(
        *steps.lock().unwrap(),
        [
            WorktreeStep::Naming,
            WorktreeStep::CheckingOut {
                branch: "fix/login-redirect".into()
            }
        ]
    );
    let worktree = chat.worktree.clone().unwrap();
    assert_eq!(worktree.branch, "fix/login-redirect");
    assert_eq!(worktree.base, "main");

    // The agent runs there, and gets it back when it's gone.
    std::fs::remove_dir_all(&worktree.root).unwrap();
    engine.send(&chat.id, "go".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(seen.runs()[0].cwd, worktree.path);
    assert!(std::path::Path::new(&worktree.root).join(".git").exists());

    engine.delete_chat(&chat.id).unwrap();
    let refname = format!("refs/heads/{}", worktree.branch);
    for _ in 0..400 {
        if !std::path::Path::new(&worktree.root).exists() && !git(path, &["show-ref", "--verify", "--quiet", &refname]) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the worktree or its branch outlived the chat");
}

#[tokio::test]
async fn a_chat_runs_on_its_harness_and_switching_starts_a_new_session() {
    let claude = Mock::new();
    let codex = Mock::new().harness(HarnessId::Codex);
    let (on_claude, on_codex) = (claude.seen(), codex.seen());
    let dir = tempfile::tempdir().unwrap();
    let hooks = Hooks {
        harnesses: vec![Arc::new(claude), Arc::new(codex)],
        text_model: Box::new(|_| None),
        idle: Box::new(|| Duration::from_secs(60)),
        worktrees: Box::new(WorktreeOptions::default),
        checkpoints: dir.path().join("checkpoints"),
    };
    let engine = Engine::new(Store::open(dir.path()).unwrap(), hooks);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(engine.store().chat(&chat.id).unwrap().unwrap().session_id.as_deref(), Some("s1"));

    let codex_config = ChatConfig {
        harness: HarnessId::Codex,
        ..ChatConfig::default()
    };
    let switched = engine.set_config(&chat.id, codex_config).unwrap();
    assert_eq!(switched.session_id, None, "Codex can't resume Claude's session");
    assert!(!engine.any_live());
    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    assert_eq!(on_claude.runs().len(), 1);
    let runs = on_codex.runs();
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].resume, None);
    assert_eq!(reply_text(&engine, &chat.id), "echo: two");
}

#[tokio::test]
async fn a_harness_thats_missing_ends_the_turn_with_an_error() {
    let (_dir, engine, _) = engine(Duration::from_secs(60));
    let config = ChatConfig {
        harness: HarnessId::Codex,
        ..ChatConfig::default()
    };
    let chat = engine.create_chat("/a".into(), config).unwrap();
    engine.send(&chat.id, "hi".into(), Vec::new()).unwrap();
    let messages = engine.store().messages(&chat.id).unwrap();
    assert!(matches!(&messages[1].parts[0], MessagePart::Error { message, .. } if message.contains("codex")));
}

/// An engine over a Claude and a Codex mock; text runs (handoff summaries
/// only) on Claude answer `summary`, or are off without one.
fn two_harnesses(summary: Option<&str>) -> (tempfile::TempDir, Engine, Arc<Seen>, Arc<Seen>) {
    let claude = match summary {
        Some(text) => Mock::new().text(text),
        None => Mock::new(),
    };
    let codex = Mock::new().harness(HarnessId::Codex);
    let (on_claude, on_codex) = (claude.seen(), codex.seen());
    let dir = tempfile::tempdir().unwrap();
    let summaries = summary.is_some();
    let hooks = Hooks {
        harnesses: vec![Arc::new(claude), Arc::new(codex)],
        text_model: Box::new(move |kind| (summaries && kind == TextUse::Handoff).then(claude_text)),
        idle: Box::new(|| Duration::from_secs(60)),
        worktrees: Box::new(WorktreeOptions::default),
        checkpoints: dir.path().join("checkpoints"),
    };
    let engine = Engine::new(Store::open(dir.path()).unwrap(), hooks);
    (dir, engine, on_claude, on_codex)
}

fn codex() -> ChatConfig {
    ChatConfig {
        harness: HarnessId::Codex,
        ..ChatConfig::default()
    }
}

#[tokio::test]
async fn a_handoff_in_the_chat_sends_the_summary_with_the_next_prompt() {
    let summary = "**Goal** Fix the login bug.\n\n**Next** Add a test.";
    let (_dir, engine, _, on_codex) = two_harnesses(Some(summary));
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "fix the login bug".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    let reply_id = engine.store().messages(&chat.id).unwrap()[1].id.clone();

    let moved = engine.handoff(&chat.id, codex(), HandoffMode::SameChat).await.unwrap();
    assert_eq!(moved.id, chat.id);
    assert_eq!(moved.config.harness, HarnessId::Codex);
    assert_eq!(moved.session_id, None);
    let handoff = &moved.handoffs[0];
    assert_eq!(handoff.after_message_id.as_deref(), Some(reply_id.as_str()));
    assert_eq!(handoff.from_session_id.as_deref(), Some("s1"));
    assert_eq!(handoff.status, HandoffStatus::Summarizing);

    // It waits for the summary, then goes with it.
    engine.send(&chat.id, "carry on".into(), Vec::new()).unwrap();
    until(|| !on_codex.runs().is_empty()).await;
    settle(&engine, &chat.id).await;
    let run = &on_codex.runs()[0];
    assert!(run.prompt.starts_with("<handoff>"), "{}", run.prompt);
    assert!(run.prompt.contains("(Claude Code)"));
    assert!(run.prompt.contains(summary));
    assert!(run.prompt.ends_with("</handoff>\n\nUser message:\ncarry on"));
    assert_eq!(run.resume, None);

    let messages = engine.store().messages(&chat.id).unwrap();
    assert!(matches!(&messages[2].parts[0], MessagePart::Text { text, .. } if text == "carry on"));
    let handoff = &engine.store().chat(&chat.id).unwrap().unwrap().handoffs[0];
    assert_eq!(handoff.status, HandoffStatus::Ready);
    assert!(handoff.delivered);

    // Only once.
    engine.send(&chat.id, "and then".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    let commands = on_codex.commands();
    assert!(commands.iter().all(|c| !format!("{c:?}").contains("<handoff>")));
}

#[tokio::test]
async fn a_handoff_to_a_new_chat_carries_the_latest_messages_without_a_summary() {
    let (_dir, engine, on_claude, on_codex) = two_harnesses(None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.rename(&chat.id, Some("Login Bug".into())).unwrap();
    engine.send(&chat.id, "fix the login bug".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;

    let next = engine.handoff(&chat.id, codex(), HandoffMode::NewChat).await.unwrap();
    assert_ne!(next.id, chat.id);
    assert_eq!(next.title.as_deref(), Some("Login Bug"));
    assert_eq!(next.handoffs[0].from_chat_id.as_deref(), Some(chat.id.as_str()));
    assert_eq!(next.handoffs[0].after_message_id, None);
    // The old chat is as it was.
    let old = engine.store().chat(&chat.id).unwrap().unwrap();
    assert_eq!(old.config.harness, HarnessId::Claude);
    assert!(old.handoffs.is_empty());

    engine.send(&next.id, "carry on".into(), Vec::new()).unwrap();
    until(|| !on_codex.runs().is_empty()).await;
    settle(&engine, &next.id).await;
    let prompt = &on_codex.runs()[0].prompt;
    assert!(prompt.contains("## Its latest messages"), "{prompt}");
    assert!(prompt.contains("User:\nfix the login bug"));
    assert!(prompt.contains("Assistant:\necho: fix the login bug"));
    assert!(!prompt.contains("User:\ncarry on"));
    assert_eq!(on_claude.runs().len(), 1);
    let handoff = &engine.store().chat(&next.id).unwrap().unwrap().handoffs[0];
    assert_eq!(handoff.status, HandoffStatus::Failed);
    assert!(handoff.delivered);
}

#[tokio::test]
async fn a_fork_copies_the_transcript_up_to_the_message_and_carries_it() {
    let (_dir, engine, on_claude, _) = two_harnesses(None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.rename(&chat.id, Some("Login Bug".into())).unwrap();
    engine.send(&chat.id, "fix the login bug".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    engine.send(&chat.id, "now the signup".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;
    let source = engine.store().messages(&chat.id).unwrap();
    assert_eq!(source.len(), 4);

    let fork = engine.fork(&chat.id, &source[1].id).await.unwrap();
    assert_ne!(fork.id, chat.id);
    assert_eq!(fork.title.as_deref(), Some("Login Bug"));
    assert_eq!(fork.session_id, None);
    let copied = engine.store().messages(&fork.id).unwrap();
    assert_eq!(copied.len(), 2);
    assert_ne!(copied[1].id, source[1].id);
    assert_eq!(copied[1].parts, source[1].parts);
    assert_eq!(fork.handoffs[0].from_chat_id.as_deref(), Some(chat.id.as_str()));
    assert_eq!(fork.handoffs[0].after_message_id.as_deref(), Some(copied[1].id.as_str()));
    // The chat forked from is as it was.
    assert_eq!(engine.store().messages(&chat.id).unwrap(), source);

    engine.send(&fork.id, "try another way".into(), Vec::new()).unwrap();
    until(|| on_claude.runs().len() == 2).await;
    settle(&engine, &fork.id).await;
    let run = &on_claude.runs()[1];
    assert_eq!(run.resume, None);
    assert!(run.prompt.contains("User:\nfix the login bug"), "{}", run.prompt);
    assert!(!run.prompt.contains("now the signup"));
    assert!(run.prompt.ends_with("User message:\ntry another way"));
    assert_eq!(engine.store().messages(&fork.id).unwrap().len(), 4);
    assert!(engine.store().chat(&fork.id).unwrap().unwrap().handoffs[0].delivered);
}

#[tokio::test]
async fn moving_back_before_a_prompt_takes_the_old_session_back() {
    let (_dir, engine, on_claude, _) = two_harnesses(None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;

    engine.handoff(&chat.id, codex(), HandoffMode::SameChat).await.unwrap();
    let back = engine
        .handoff(&chat.id, ChatConfig::default(), HandoffMode::SameChat)
        .await
        .unwrap();
    assert!(back.handoffs.is_empty());
    assert_eq!(back.session_id.as_deref(), Some("s1"));

    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    until(|| on_claude.runs().len() == 2).await;
    settle(&engine, &chat.id).await;
    let run = &on_claude.runs()[1];
    assert_eq!(run.resume.as_deref(), Some("s1"));
    assert_eq!(run.prompt, "two");
}

#[tokio::test]
async fn a_handoff_waits_for_the_turn_and_a_prompt() {
    let (_dir, engine, _, _) = two_harnesses(None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    assert!(matches!(
        engine.handoff(&chat.id, codex(), HandoffMode::NewChat).await,
        Err(EngineError::NothingToHandOff)
    ));
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    assert!(matches!(
        engine.handoff(&chat.id, codex(), HandoffMode::SameChat).await,
        Err(EngineError::Busy)
    ));
}

#[tokio::test]
async fn another_model_of_the_same_harness_is_handed_off_in_a_new_session() {
    let (_dir, engine, on_claude, _) = two_harnesses(None);
    let opus = ChatConfig {
        model: Some("opus".into()),
        ..ChatConfig::default()
    };
    let sonnet = ChatConfig {
        model: Some("sonnet".into()),
        ..ChatConfig::default()
    };
    let chat = engine.create_chat("/a".into(), opus.clone()).unwrap();
    engine.send(&chat.id, "one".into(), Vec::new()).unwrap();
    settle(&engine, &chat.id).await;

    // Same model: nothing to hand off.
    let same = engine.handoff(&chat.id, opus.clone(), HandoffMode::SameChat).await.unwrap();
    assert!(same.handoffs.is_empty());
    assert_eq!(same.session_id.as_deref(), Some("s1"));

    let moved = engine.handoff(&chat.id, sonnet, HandoffMode::SameChat).await.unwrap();
    assert_eq!(moved.session_id, None);
    assert_eq!(moved.handoffs[0].from_model.as_deref(), Some("opus"));
    assert_eq!(moved.handoffs[0].to_model.as_deref(), Some("sonnet"));

    engine.send(&chat.id, "two".into(), Vec::new()).unwrap();
    until(|| on_claude.runs().len() == 2).await;
    settle(&engine, &chat.id).await;
    let run = &on_claude.runs()[1];
    assert_eq!(run.resume, None);
    assert_eq!(run.config.model.as_deref(), Some("sonnet"));
    assert!(run.prompt.contains("model opus"), "{}", run.prompt);
    assert!(run.prompt.contains("User:\none"));

    // Back to Opus before a prompt would restore its session; after one, it's a new handoff.
    let back = engine.handoff(&chat.id, opus, HandoffMode::SameChat).await.unwrap();
    assert_eq!(back.handoffs.len(), 2);
    assert_eq!(back.session_id, None);
}

// Agents running agents

fn ask_approval(id: &str) -> Step {
    Step::Ask {
        request_id: id.into(),
        request: vespcode_proto::InputRequest::Approval {
            title: "Run command".into(),
            call: None,
            tool_call_id: None,
            reason: None,
        },
    }
}

#[tokio::test]
async fn a_child_runs_like_its_parent_and_reports_its_reply() {
    let (_dir, engine, _) = engine(Duration::from_secs(60));
    let config = ChatConfig {
        model: Some("m1".into()),
        access: vespcode_proto::AccessMode::Supervised,
        plan: true,
        ..ChatConfig::default()
    };
    let parent = engine.create_chat("/a".into(), config).unwrap();
    let agent = ChildAgent::default();
    let child = engine.start_child(&parent.id, agent, Some(" Tests ".into()), "fix it".into()).unwrap();
    assert_eq!(child.parent_chat_id.as_deref(), Some(parent.id.as_str()));
    assert_eq!((child.cwd.as_str(), child.title.as_deref()), ("/a", Some("Tests")));
    assert_eq!(child.config.model.as_deref(), Some("m1"), "the parent's model on the same harness");
    assert_eq!((child.config.access, child.config.plan), (vespcode_proto::AccessMode::Supervised, true));

    let status = engine.wait_child(&child, Duration::from_secs(5)).await.unwrap();
    assert_eq!(status.state, ChildState::Idle);
    assert_eq!(status.reply.as_deref(), Some("echo: fix it"));
    assert_eq!(engine.children(&parent.id).unwrap().len(), 1);

    // No chats of chats, and only a parent's own children.
    assert!(matches!(
        engine.start_child(&child.id, ChildAgent::default(), None, "more".into()),
        Err(EngineError::Nested)
    ));
    let other = engine.create_chat("/b".into(), ChatConfig::default()).unwrap();
    assert!(matches!(engine.child(&other.id, &child.id), Err(EngineError::NotAChild(_))));
    assert!(engine.child(&parent.id, &child.id).is_ok());
}

#[test]
fn another_harness_takes_its_own_defaults() {
    let parent = ChatConfig {
        model: Some("opus".into()),
        reasoning: Some(vespcode_proto::ReasoningLevel::High),
        ..ChatConfig::default()
    };
    let agent = ChildAgent {
        harness: HarnessId::Codex,
        ..ChildAgent::default()
    };
    let config = agents::child_config(&parent, agent);
    assert_eq!((config.harness, config.model, config.reasoning), (HarnessId::Codex, None, None));
}

#[tokio::test]
async fn waiting_returns_when_a_child_asks_something_new() {
    let mock = Mock::new().script(|turn| vec![ask_approval(&format!("r{}", turn.turn)), Step::text(format!("echo: {}", turn.prompt))]);
    let (_dir, engine, _) = engine_with(mock, Duration::from_secs(60), |_| None);
    let parent = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    let child = engine.start_child(&parent.id, ChildAgent::default(), None, "go".into()).unwrap();

    let status = engine.wait_child(&child, Duration::from_secs(5)).await.unwrap();
    assert_eq!(status.state, ChildState::WaitingOnUser);
    assert!(engine.state().sessions[&child.id].asking, "the sidebar hears it asks");
    // Still waiting on the same question: that's no news.
    let status = engine.wait_child(&child, Duration::from_millis(50)).await.unwrap();
    assert_eq!(status.state, ChildState::WaitingOnUser);

    engine.answer(&child.id, "r1", approve()).unwrap();
    let status = engine.wait_child(&child, Duration::from_secs(5)).await.unwrap();
    assert_eq!((status.state, status.reply.as_deref()), (ChildState::Idle, Some("echo: go")));
    assert!(engine.state().sessions.get(&child.id).is_none_or(|s| !s.asking));
}

#[tokio::test]
async fn stopping_a_parent_stops_its_children() {
    let (_dir, engine, _) = held_engine();
    let parent = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    engine.send(&parent.id, "plan".into(), Vec::new()).unwrap();
    let child = engine.start_child(&parent.id, ChildAgent::default(), None, "work".into()).unwrap();
    assert_eq!(engine.child_status(&child).unwrap().state, ChildState::Working);

    engine.interrupt(&parent.id);
    let status = engine.wait_child(&child, Duration::from_secs(5)).await.unwrap();
    assert_eq!(status.state, ChildState::Idle);
    assert!(status.stopped);
}

/// A repository with `a.txt` ("before") in it, and an engine whose turns each
/// wait for [`Files`] to let them end; none without git.
struct Files {
    repo: tempfile::TempDir,
    engine: Engine,
    dir: tempfile::TempDir,
    chat: Chat,
}

impl Files {
    fn new() -> Option<Self> {
        let repo = tempfile::tempdir().unwrap();
        let init = std::process::Command::new("git").args(["init", "-q"]).current_dir(repo.path()).output();
        // Without git there's nothing to check out.
        if !init.is_ok_and(|out| out.status.success()) {
            return None;
        }
        std::fs::write(repo.path().join("a.txt"), "before
").unwrap();
        let (dir, engine, _) = held_engine();
        let cwd = repo.path().to_string_lossy().into_owned();
        let chat = engine.create_chat(cwd, ChatConfig::default()).unwrap();
        Some(Self { repo, engine, dir, chat })
    }

    /// Plays a turn that does `work` to the files; its prompt's id.
    async fn turn(&self, prompt: &str, work: impl FnOnce(&Path)) -> String {
        let id = &self.chat.id;
        self.engine.send(id, prompt.into(), Vec::new()).unwrap();
        // Its start is kept before the agent changes anything.
        self.engine.turn_changes(id, None).await.unwrap();
        work(self.repo.path());
        self.engine.answer(id, "r1", approve()).unwrap();
        settle(&self.engine, id).await;
        // And its end before anything else does.
        self.engine.turn_changes(id, None).await.unwrap();
        let messages = self.engine.store().messages(id).unwrap();
        messages[messages.len() - 2].id.clone()
    }

    fn write(&self, name: &str, text: &str) {
        std::fs::write(self.repo.path().join(name), text).unwrap();
    }

    /// `name`'s text; none when it isn't there.
    fn read(&self, name: &str) -> Option<String> {
        std::fs::read_to_string(self.repo.path().join(name)).ok()
    }

    async fn patch(&self, message_id: Option<&str>) -> String {
        self.engine.turn_changes(&self.chat.id, message_id).await.unwrap().unwrap().patch
    }

    /// Each turn's files changed, and whether it's undone.
    async fn turns(&self) -> Vec<(u32, bool)> {
        self.engine.turn_changes(&self.chat.id, None).await.unwrap();
        let checkpoints = self.engine.turn_checkpoints(&self.chat.id);
        checkpoints.iter().map(|c| (c.files, c.undone)).collect()
    }
}


#[tokio::test]
async fn every_turn_keeps_its_changes() {
    let Some(files) = Files::new() else { return };
    let (engine, id) = (&files.engine, &files.chat.id);
    // Nothing before a prompt.
    assert!(engine.turn_changes(id, None).await.unwrap().is_none());
    assert!(matches!(engine.revert_turn(id, None).await, Err(EngineError::NoCheckpoint)));

    files.turn("one", |repo| std::fs::write(repo.join("a.txt"), "first\n").unwrap()).await;
    files.turn("two", |repo| std::fs::write(repo.join("b.txt"), "second\n").unwrap()).await;
    // The user's own edits after a turn aren't its.
    files.write("mine.txt", "mine\n");
    files.turn("three", |_| {}).await;

    assert_eq!(files.turns().await, [(1, false), (1, false), (0, false)]);
    let replies: Vec<String> = engine.turn_checkpoints(id).into_iter().map(|c| c.message_id).collect();
    let first = files.patch(Some(&replies[0])).await;
    assert!(first.contains("-before\n+first\n") && !first.contains("b.txt"), "{first}");
    let second = files.patch(Some(&replies[1])).await;
    assert!(second.contains("+++ b/b.txt") && !second.contains("mine.txt"), "{second}");
    assert!(files.patch(None).await.is_empty());

    // Watchers get them, and a fork has them too.
    let (updates, sink) = collect();
    engine.watch_messages(id, sink).unwrap();
    assert!(matches!(&updates.lock().unwrap()[1], MessagesUpdate::Checkpoints { checkpoints } if checkpoints.len() == 3));
    let fork = engine.fork(id, &replies[1]).await.unwrap();
    let forked = engine.turn_checkpoints(&fork.id);
    assert_eq!(forked.iter().map(|c| c.files).collect::<Vec<_>>(), [1, 1]);
    let messages = engine.store().messages(&fork.id).unwrap();
    assert_eq!(forked[1].prompt_id.as_ref(), Some(&messages[2].id));
    assert_eq!(forked[1].message_id, messages[3].id);

    // They go with their chat, and their files with a later sweep.
    let store = std::fs::read_dir(files.dir.path().join("checkpoints")).unwrap().next().unwrap().unwrap().path();
    assert!(!store.join("stale").exists());
    engine.delete_chat(id).unwrap();
    assert!(store.join("stale").exists());
    assert!(engine.turn_checkpoints(id).is_empty());
    assert_eq!(engine.turn_checkpoints(&fork.id).len(), 2);
}

#[tokio::test]
async fn the_latest_turn_is_undone_and_redone() {
    let Some(files) = Files::new() else { return };
    let (engine, id) = (&files.engine, &files.chat.id);
    files
        .turn("one", |repo| {
            std::fs::write(repo.join("a.txt"), "after\n").unwrap();
            std::fs::write(repo.join("new.txt"), "new\n").unwrap();
        })
        .await;
    files.write("mine.txt", "mine\n");

    // One file.
    assert_eq!(engine.revert_turn(id, Some(vec!["new.txt".into()])).await.unwrap(), ["new.txt"]);
    assert_eq!(files.read("new.txt"), None);
    assert_eq!(files.turns().await, [(1, false)]);
    assert!(!files.patch(None).await.contains("new.txt"));
    assert_eq!(engine.undo_restore(id).await.unwrap(), ["new.txt"]);
    assert_eq!(files.turns().await, [(2, false)]);
    assert!(matches!(engine.undo_restore(id).await, Err(EngineError::NoCheckpoint)));

    // All of them; the user's own stays.
    assert_eq!(engine.revert_turn(id, None).await.unwrap(), ["a.txt", "new.txt"]);
    assert_eq!(files.read("a.txt").as_deref(), Some("before\n"));
    assert_eq!(files.read("mine.txt").as_deref(), Some("mine\n"));
    assert_eq!(files.turns().await, [(2, true)]);
    assert!(matches!(engine.revert_turn(id, None).await, Err(EngineError::NoCheckpoint)));
    assert_eq!(engine.undo_restore(id).await.unwrap(), ["a.txt", "new.txt"]);
    assert_eq!(files.read("new.txt").as_deref(), Some("new\n"));
    assert_eq!(files.turns().await, [(2, false)]);
}

#[tokio::test]
async fn files_are_restored_to_before_any_prompt() {
    let Some(files) = Files::new() else { return };
    let (engine, id) = (&files.engine, &files.chat.id);
    let write = |text: &'static str| move |repo: &Path| std::fs::write(repo.join("a.txt"), text).unwrap();
    let one = files.turn("one", write("first\n")).await;
    let two = files.turn("two", write("second\n")).await;
    files.turn("three", write("third\n")).await;

    let preview = engine.preview_restore(id, &two).await.unwrap();
    assert!(preview.changes.patch.contains("-third\n+first\n"), "{}", preview.changes.patch);
    assert_eq!(preview.branch, preview.branch_now);
    assert_eq!(files.read("a.txt").as_deref(), Some("third\n"), "a preview touches nothing");

    assert_eq!(engine.restore_checkpoint(id, &two).await.unwrap(), ["a.txt"]);
    assert_eq!(files.read("a.txt").as_deref(), Some("first\n"));
    assert_eq!(files.turns().await, [(1, false), (1, true), (1, true)]);
    // Back further, then forward again.
    engine.restore_checkpoint(id, &one).await.unwrap();
    assert_eq!(files.read("a.txt").as_deref(), Some("before\n"));
    assert_eq!(files.turns().await, [(1, true), (1, true), (1, true)]);
    engine.undo_restore(id).await.unwrap();
    assert_eq!(files.read("a.txt").as_deref(), Some("first\n"));
    assert_eq!(files.turns().await, [(1, false), (1, true), (1, true)]);
    engine.restore_checkpoint(id, &one).await.unwrap();

    // The agent hears of it once, with the next prompt.
    files.turn("four", |_| {}).await;
    let reply = |engine: &Engine| {
        let messages = engine.store().messages(id).unwrap();
        match &messages.last().unwrap().parts[0] {
            MessagePart::Text { text, .. } => text.clone(),
            other => panic!("{other:?}"),
        }
    };
    let text = reply(engine);
    assert!(text.contains("put these files back") && text.contains(": a.txt.") && text.ends_with("four"), "{text}");
    files.turn("five", |_| {}).await;
    assert_eq!(reply(engine), "echo: five");
    // A turn since: the way back is gone.
    assert!(matches!(engine.undo_restore(id).await, Err(EngineError::NoCheckpoint)));
    assert!(matches!(engine.restore_checkpoint(id, "nope").await, Err(EngineError::NoCheckpoint)));
}

#[tokio::test]
async fn files_stay_put_while_an_agent_works_on_them() {
    let Some(files) = Files::new() else { return };
    let (engine, id) = (&files.engine, &files.chat.id);
    let one = files.turn("one", |repo| std::fs::write(repo.join("a.txt"), "after\n").unwrap()).await;
    let other = engine.create_chat(files.chat.cwd.clone(), ChatConfig::default()).unwrap();
    engine.send(&other.id, "go".into(), Vec::new()).unwrap();
    engine.turn_changes(&other.id, None).await.unwrap();
    assert!(matches!(engine.restore_checkpoint(id, &one).await, Err(EngineError::FolderBusy)));
    engine.interrupt(&other.id);
    settle(engine, &other.id).await;

    engine.send(id, "two".into(), Vec::new()).unwrap();
    assert!(matches!(engine.restore_checkpoint(id, &one).await, Err(EngineError::Busy)));
    assert!(matches!(engine.revert_turn(id, None).await, Err(EngineError::Busy)));
    assert_eq!(files.read("a.txt").as_deref(), Some("after\n"));
}

#[tokio::test]
async fn checkpoints_outlive_a_restart() {
    let Some(files) = Files::new() else { return };
    let one = files.turn("one", |repo| std::fs::write(repo.join("a.txt"), "after\n").unwrap()).await;
    assert_eq!(files.turns().await, [(1, false)]);
    // Cut short: the next turn's start is where it ended.
    let id = files.chat.id.clone();
    files.engine.send(&id, "two".into(), Vec::new()).unwrap();
    files.engine.turn_changes(&id, None).await.unwrap();
    files.write("b.txt", "cut short\n");
    files.engine.close_all();
    let Files { repo, engine, dir, chat } = files;
    drop(engine);

    let mock = Mock::new().script(|turn| vec![Step::Wait, Step::text(format!("echo: {}", turn.prompt))]);
    let hooks = Hooks {
        harnesses: vec![Arc::new(mock)],
        text_model: Box::new(|_| None),
        idle: Box::new(|| Duration::from_secs(60)),
        worktrees: Box::new(WorktreeOptions::default),
        checkpoints: dir.path().join("checkpoints"),
    };
    let store = Store::open(dir.path()).unwrap();
    store.recover().unwrap();
    let engine = Engine::new(store, hooks);
    let files = Files { repo, engine, dir, chat };
    files.turn("three", |_| {}).await;
    assert_eq!(files.turns().await, [(1, false), (1, false), (0, false)]);
    files.engine.restore_checkpoint(&id, &one).await.unwrap();
    assert_eq!(files.read("a.txt").as_deref(), Some("before\n"));
    assert_eq!(files.read("b.txt"), None);
}

#[test]
fn watchers_batch_a_chats_events_until_its_next_update() {
    let mut watchers = Watchers::default();
    let (updates, sink) = collect();
    let id = watchers.id();
    watchers.messages.push((id, "c".into(), Box::new(sink)));
    let text = |text: &str| AgentEvent::TextDelta { text: text.into() };

    assert!(watchers.event("c", "m".into(), text("a")), "the first is held, and a flush is due");
    assert!(!watchers.event("c", "m".into(), text("b")));
    assert!(!watchers.event("c", "m".into(), AgentEvent::ReasoningDelta { text: "r".into() }));
    assert!(!watchers.event("c", "m2".into(), text("c")));
    // Nobody watches this one: nothing's held for it.
    assert!(!watchers.event("other", "m".into(), text("x")));
    assert!(updates.lock().unwrap().is_empty());

    watchers.messages("c", MessagesUpdate::Removed { message_ids: Vec::new() });
    let updates = updates.lock().unwrap();
    assert_eq!(
        *updates,
        [
            MessagesUpdate::Events {
                message_id: "m".into(),
                events: vec![text("ab"), AgentEvent::ReasoningDelta { text: "r".into() }],
            },
            MessagesUpdate::Events {
                message_id: "m2".into(),
                events: vec![text("c")],
            },
            MessagesUpdate::Removed { message_ids: Vec::new() },
        ]
    );
    assert!(watchers.pending.is_empty());
}

#[tokio::test]
async fn a_watcher_opened_mid_reply_gets_it_once() {
    let mock = Mock::new().script(|_| vec![Step::text("a"), Step::Wait, Step::text("b")]);
    let (_dir, engine, _) = engine_with(mock, Duration::from_secs(60), |_| None);
    let chat = engine.create_chat("/a".into(), ChatConfig::default()).unwrap();
    // Another watcher, so the reply's events are held back for a batch.
    let (_, sink) = collect();
    engine.watch_messages(&chat.id, sink).unwrap();
    engine.send(&chat.id, "go".into(), Vec::new()).unwrap();
    until(|| {
        let state = engine.state();
        state.runs[&chat.id].turn.as_ref().is_some_and(|t| !t.assistant.parts.is_empty())
    })
    .await;

    let (updates, sink) = collect();
    engine.watch_messages(&chat.id, sink).unwrap();
    engine.answer(&chat.id, "r", approve()).unwrap();
    settle(&engine, &chat.id).await;

    let updates = updates.lock().unwrap();
    let MessagesUpdate::Snapshot { messages } = &updates[0] else {
        panic!("{:?}", updates[0]);
    };
    let mut reply = messages.last().unwrap().clone();
    assert!(matches!(&reply.parts[..], [MessagePart::Text { text, .. }] if text == "a"));
    // What follows the snapshot folds into it without repeating any of it.
    for update in &updates[1..] {
        if let MessagesUpdate::Events { message_id, events } = update {
            assert_eq!(*message_id, reply.id);
            for event in events {
                vespcode_proto::fold_event(&mut reply.parts, event);
            }
        }
    }
    assert!(matches!(&reply.parts[..], [MessagePart::Text { text, .. }] if text == "ab"));
}
