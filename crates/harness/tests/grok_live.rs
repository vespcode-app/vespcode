//! Against the installed `grok`, on its cheapest model (Grok 4.5 at low
//! effort) with one-word replies, so it spends little:
//!
//!     cargo test -p vespcode-harness --test grok_live -- --ignored --test-threads 1

use std::time::Duration;

use vespcode_harness::grok::{Grok, Options};
use vespcode_harness::{Harness, Run};
use vespcode_proto::{
    AccessMode, AgentEvent, ChatConfig, DoneStatus, HarnessId, InputRequest, InputResponse, ReasoningLevel,
    RunRequest, ToolCall, UserInputAnswer,
};

/// The cheapest model grok lists (its Fast variants cost twice as much).
const MODEL: &str = "grok-4.5";

fn grok() -> Grok {
    Grok::new(Options::default)
}

fn request(prompt: &str, cwd: &std::path::Path, access: AccessMode) -> RunRequest {
    RunRequest {
        prompt: prompt.into(),
        cwd: cwd.display().to_string(),
        config: ChatConfig {
            harness: HarnessId::Grok,
            model: Some(MODEL.into()),
            reasoning: Some(ReasoningLevel::Low),
            access,
            ..ChatConfig::default()
        },
        ..RunRequest::default()
    }
}

fn scratch(name: &str) -> std::path::PathBuf {
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("vespcode-grok-{name}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn next(run: &mut Run) -> AgentEvent {
    tokio::time::timeout(Duration::from_secs(180), run.events.recv())
        .await
        .expect("no event within 3 minutes")
        .expect("stream ended early")
}

/// The turn's text, its end, its session, and every event.
async fn turn(run: &mut Run) -> (String, DoneStatus, Option<String>, Vec<AgentEvent>) {
    let mut text = String::new();
    let mut session = None;
    let mut error = None;
    let mut events = Vec::new();
    loop {
        let event = next(run).await;
        println!("{event:?}");
        match &event {
            AgentEvent::SessionStarted { session_id } => session = Some(session_id.clone()),
            AgentEvent::TextDelta { text: t } => text.push_str(t),
            AgentEvent::Error { message } => error = Some(message.clone()),
            AgentEvent::Done { status } => {
                assert_ne!(*status, DoneStatus::Errored, "{error:?}");
                return (text, *status, session, events);
            }
            _ => {}
        }
        events.push(event);
    }
}

#[tokio::test]
#[ignore = "starts the real grok CLI"]
async fn catalog_lists_models() {
    let grok = grok();
    grok.catalog();
    // The list arrives in the background.
    for _ in 0..60 {
        let catalog = grok.catalog();
        if !catalog.models.is_empty() {
            println!("{catalog:?}");
            assert!(catalog.installed);
            let model = catalog.models.iter().find(|m| m.id == MODEL).expect("the test model");
            assert!(model.reasoning_levels.contains(&ReasoningLevel::Low), "{model:?}");
            return;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    panic!("no models listed");
}

#[tokio::test]
#[ignore = "spends a little on the real grok CLI"]
async fn tools_decode_and_a_resumed_session_remembers() {
    let dir = scratch("resume");
    let mut run = grok()
        .run(request(
            "Create the file hello.txt containing hi with your file tool, then run the shell command: echo done. \
             Remember the word: kiwi. Reply with only: ok",
            &dir,
            AccessMode::FullAccess,
        ))
        .unwrap();
    let (_, status, session, events) = turn(&mut run).await;
    assert_eq!(status, DoneStatus::Completed);
    assert_eq!(std::fs::read_to_string(dir.join("hello.txt")).unwrap().trim(), "hi");
    let write = events
        .iter()
        .find_map(|e| match e {
            AgentEvent::ToolCall { id, call: ToolCall::WriteFile { path, .. } } if path.ends_with("hello.txt") => Some(id.clone()),
            _ => None,
        })
        .expect("the write");
    assert!(events.iter().any(|e| matches!(e, AgentEvent::ToolResult { id, is_error: false, .. } if *id == write)));
    let exec = events
        .iter()
        .find_map(|e| match e {
            AgentEvent::ToolCall { id, call: ToolCall::Exec { command, .. } } if command.contains("echo") => Some(id.clone()),
            _ => None,
        })
        .expect("the command");
    assert!(events.iter().any(
        |e| matches!(e, AgentEvent::ToolResult { id, output: Some(out), .. } if *id == exec && out.contains("done"))
    ));
    assert!(events.iter().any(|e| matches!(e, AgentEvent::Usage { .. })));
    assert!(events.iter().any(|e| matches!(e, AgentEvent::ContextUsage { tokens: Some(_), window: Some(_), .. })));
    let session = session.expect("a session id");
    run.handle.close();

    let mut resumed = request("Reply with only the word I asked you to remember.", &dir, AccessMode::FullAccess);
    resumed.resume = Some(session.clone());
    let mut run = grok().run(resumed).unwrap();
    let (text, _, again, events) = turn(&mut run).await;
    assert!(!events.iter().any(|e| matches!(e, AgentEvent::Error { .. })), "resumed without a note");
    assert_eq!(again.as_deref(), Some(session.as_str()));
    assert!(text.to_lowercase().contains("kiwi"), "{text}");
    run.handle.close();
}

#[tokio::test]
#[ignore = "spends a little on the real grok CLI"]
async fn questions_and_plans_are_asked_and_approving_implements() {
    let dir = scratch("plan");
    let mut req = request(
        "First use your ask_user_question tool to ask me which letter I want, with the options A and B. \
         Then write a one-line plan to create letter.txt containing my answer, and call exit_plan_mode. \
         Once it's approved, create the file and reply with only: ok",
        &dir,
        AccessMode::FullAccess,
    );
    req.config.plan = true;
    let mut run = grok().run(req).unwrap();
    let (mut asked, mut planned) = (false, false);
    loop {
        let event = next(&mut run).await;
        println!("{event:?}");
        match event {
            AgentEvent::InputRequested { request_id, request: InputRequest::Questions { questions } } => {
                let q = &questions[0];
                assert!(q.options.iter().any(|o| o.label == "A"), "{q:?}");
                asked = true;
                run.handle.answer(
                    request_id,
                    InputResponse::Questions {
                        answers: vec![UserInputAnswer { question_id: q.id.clone(), labels: vec!["A".into()] }],
                    },
                );
            }
            AgentEvent::InputRequested { request_id, request: InputRequest::Plan { plan } } => {
                assert!(plan.contains("letter.txt"), "{plan}");
                planned = true;
                run.handle.answer(request_id, InputResponse::Plan { approve: true, feedback: None });
            }
            AgentEvent::Done { status } => {
                assert_eq!(status, DoneStatus::Completed);
                break;
            }
            _ => {}
        }
    }
    assert!(asked, "the question was asked");
    assert!(planned, "the plan was asked about");
    assert_eq!(std::fs::read_to_string(dir.join("letter.txt")).unwrap().trim(), "A");
    run.handle.close();
}

#[tokio::test]
#[ignore = "spends a little on the real grok CLI"]
async fn interrupt_stops_the_turn_and_the_session_goes_on() {
    let dir = scratch("interrupt");
    let mut run = grok()
        .run(request("Count from 1 to 300, one number per line, nothing else.", &dir, AccessMode::FullAccess))
        .unwrap();
    loop {
        match next(&mut run).await {
            AgentEvent::TextDelta { .. } => {
                run.handle.interrupt();
                break;
            }
            AgentEvent::Done { status } => panic!("ended before it could be stopped: {status:?}"),
            _ => {}
        }
    }
    let status = loop {
        if let AgentEvent::Done { status } = next(&mut run).await {
            break status;
        }
    };
    assert_eq!(status, DoneStatus::Interrupted);
    run.handle.send("Reply with only: ok", Vec::new());
    let (text, status, ..) = turn(&mut run).await;
    assert_eq!(status, DoneStatus::Completed);
    assert!(!text.trim().is_empty());
    run.handle.close();
}

#[tokio::test]
#[ignore = "spends a little on the real grok CLI"]
async fn text_runs_answer_without_tools() {
    let mut run = grok().run_text("Name a fruit. Reply with one word.".into(), Some(MODEL)).unwrap();
    let (text, status, ..) = turn(&mut run).await;
    assert_eq!(status, DoneStatus::Completed);
    assert!(!text.trim().is_empty());
    run.handle.close();
}
