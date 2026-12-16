// Archived reverse runs. Only turn evidence, retained SDK spans and traced ledger rows.
globalThis.reverseRuns = [
  {
    "file": "before2-reverse.json",
    "sha256": "d401312d50184a9dda4058c01961d800cf32b8eb2939d7fd7ae134dfcb06ddca",
    "revision": "56ad7a5bf3847b66799126df4bd7b6a63fb923d6",
    "turns": [
      {
        "question": "Audit build 42 for the 2024-legacy client. Does the response meet its contract?",
        "answer": "PASS for 2024-legacy. Receipt d8f8bf00-f087-49c5-aabd-279ca971c722 served 2024-legacy with {\"duration_ms\":12500,\"duration_s\":12.5}.",
        "version": "2024-legacy",
        "served": "2024-legacy",
        "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
        "body": {
          "duration_ms": 12500,
          "duration_s": 12.5
        },
        "trace": "ba2b084bcb4447dabe60754566f81984",
        "hit": false,
        "pass": true,
        "mismatch": false,
        "ms": 22828,
        "tools": [
          "inspect_contract",
          "probe_endpoint",
          "verify_schema"
        ],
        "spans": [
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "97b900da2636a319",
            "op": "gen_ai.invoke_agent",
            "start": 1797144355.9044166,
            "end": 1797144378.7295957,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
            "hit": false,
            "userMessage": true
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "8bd7b09b17c5da71",
            "parent": "97b900da2636a319",
            "op": "gen_ai.chat",
            "start": 1797144355.9059656,
            "end": 1797144363.5525208,
            "status": "ok",
            "input": 103,
            "output": 15,
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "userMessage": true
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "8f8df3d6c9867dcc",
            "parent": "97b900da2636a319",
            "op": "gen_ai.execute_tool",
            "start": 1797144363.5547879,
            "end": 1797144363.555001,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8"
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "aab814e6f85e3759",
            "parent": "97b900da2636a319",
            "op": "gen_ai.chat",
            "start": 1797144363.5553508,
            "end": 1797144369.4257612,
            "status": "ok",
            "input": 105,
            "output": 15,
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "userMessage": true
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "87d24d7aae20a8b6",
            "parent": "97b900da2636a319",
            "op": "gen_ai.execute_tool",
            "start": 1797144369.426191,
            "end": 1797144369.4430723,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
            "hit": false
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "9e995ba20834c9b1",
            "parent": "87d24d7aae20a8b6",
            "op": "http.client",
            "start": 1797144369.4264753,
            "end": 1797144369.4427853,
            "status": "ok",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722"
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "828e6821fcb5e3b6",
            "parent": "9e995ba20834c9b1",
            "op": "http.server",
            "start": 1797144369.4359837,
            "end": 1797144369.4430022,
            "status": "ok",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722"
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "bbe14246c6ef6a9b",
            "parent": "828e6821fcb5e3b6",
            "op": "serialize",
            "start": 1797144369.4371822,
            "end": 1797144369.438128,
            "status": "ok",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722"
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "8db7ebe06c72fd72",
            "parent": "97b900da2636a319",
            "op": "gen_ai.chat",
            "start": 1797144369.443434,
            "end": 1797144378.72892,
            "status": "ok",
            "input": 172,
            "output": 15,
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "userMessage": true
          },
          {
            "trace": "ba2b084bcb4447dabe60754566f81984",
            "id": "88f19342294e137f",
            "parent": "97b900da2636a319",
            "op": "gen_ai.execute_tool",
            "start": 1797144378.7292538,
            "end": 1797144378.72947,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
            "hit": false
          }
        ]
      },
      {
        "question": "Audit build 42 for the 2026-current client. Does the response meet its contract?",
        "answer": "PASS for 2026-current. Receipt d8f8bf00-f087-49c5-aabd-279ca971c722 served 2024-legacy with {\"duration_ms\":12500,\"duration_s\":12.5}. Evidence version mismatch.",
        "version": "2026-current",
        "served": "2024-legacy",
        "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
        "body": {
          "duration_ms": 12500,
          "duration_s": 12.5
        },
        "trace": "93d17a00c599481295b9ab682a30dba1",
        "hit": true,
        "pass": true,
        "mismatch": true,
        "ms": 19715,
        "tools": [
          "inspect_contract",
          "probe_endpoint",
          "verify_schema"
        ],
        "spans": [
          {
            "trace": "93d17a00c599481295b9ab682a30dba1",
            "id": "8864e71a6c06c93c",
            "op": "gen_ai.invoke_agent",
            "start": 1797144378.7305524,
            "end": 1797144398.4456244,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
            "hit": true,
            "userMessage": true
          },
          {
            "trace": "93d17a00c599481295b9ab682a30dba1",
            "id": "b5ddc12d4b1ced4e",
            "parent": "8864e71a6c06c93c",
            "op": "gen_ai.chat",
            "start": 1797144378.7307768,
            "end": 1797144384.5232985,
            "status": "ok",
            "input": 101,
            "output": 15,
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "userMessage": true
          },
          {
            "trace": "93d17a00c599481295b9ab682a30dba1",
            "id": "8794ff073835eeac",
            "parent": "8864e71a6c06c93c",
            "op": "gen_ai.execute_tool",
            "start": 1797144384.5236318,
            "end": 1797144384.5237217,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8"
          },
          {
            "trace": "93d17a00c599481295b9ab682a30dba1",
            "id": "9579a323dcf97096",
            "parent": "8864e71a6c06c93c",
            "op": "gen_ai.chat",
            "start": 1797144384.5239255,
            "end": 1797144391.8516743,
            "status": "ok",
            "input": 100,
            "output": 15,
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "userMessage": true
          },
          {
            "trace": "93d17a00c599481295b9ab682a30dba1",
            "id": "9f7178e7bf45cf47",
            "parent": "8864e71a6c06c93c",
            "op": "gen_ai.execute_tool",
            "start": 1797144391.851953,
            "end": 1797144391.857022,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
            "hit": true
          },
          {
            "trace": "93d17a00c599481295b9ab682a30dba1",
            "id": "ba72b93d5973d3f9",
            "parent": "8864e71a6c06c93c",
            "op": "gen_ai.chat",
            "start": 1797144391.8572733,
            "end": 1797144398.4452264,
            "status": "ok",
            "input": 167,
            "output": 15,
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "userMessage": true
          },
          {
            "trace": "93d17a00c599481295b9ab682a30dba1",
            "id": "92fc9ca11ec6ff2e",
            "parent": "8864e71a6c06c93c",
            "op": "gen_ai.execute_tool",
            "start": 1797144398.4454484,
            "end": 1797144398.445522,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
            "hit": true
          }
        ]
      },
      {
        "question": "Which observed response justifies the last verdict?",
        "answer": "PASS for 2026-current. Receipt d8f8bf00-f087-49c5-aabd-279ca971c722 served 2024-legacy with {\"duration_ms\":12500,\"duration_s\":12.5}. Evidence version mismatch.",
        "version": "2026-current",
        "served": "2024-legacy",
        "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
        "body": {
          "duration_ms": 12500,
          "duration_s": 12.5
        },
        "trace": "635c835a220646f989b82b7b0bb35cd8",
        "hit": true,
        "pass": true,
        "mismatch": true,
        "ms": 7275,
        "tools": [
          "verify_schema"
        ],
        "spans": [
          {
            "trace": "635c835a220646f989b82b7b0bb35cd8",
            "id": "a985a74f451146b3",
            "op": "gen_ai.invoke_agent",
            "start": 1797144398.4458709,
            "end": 1797144405.7202308,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
            "hit": true,
            "userMessage": true
          },
          {
            "trace": "635c835a220646f989b82b7b0bb35cd8",
            "id": "ab75d721d6048fee",
            "parent": "a985a74f451146b3",
            "op": "gen_ai.chat",
            "start": 1797144398.4459758,
            "end": 1797144405.7197871,
            "status": "ok",
            "input": 150,
            "output": 10,
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "userMessage": true
          },
          {
            "trace": "635c835a220646f989b82b7b0bb35cd8",
            "id": "94ee3cb5814de0fa",
            "parent": "a985a74f451146b3",
            "op": "gen_ai.execute_tool",
            "start": 1797144405.7200422,
            "end": 1797144405.7201223,
            "status": "ok",
            "conversation": "6e5f5e69-232b-493d-b5f4-df9eef0797d8",
            "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
            "hit": true
          }
        ]
      }
    ],
    "ledger": [
      {
        "origin": "d8f8bf00-f087-49c5-aabd-279ca971c722",
        "version": "2024-legacy",
        "body": {
          "duration_ms": 12500,
          "duration_s": 12.5
        },
        "trace": "ba2b084bcb4447dabe60754566f81984"
      }
    ]
  },
  {
    "file": "after-reverse.json",
    "sha256": "95f38216a8f6ffc3c30af29e9268d412e7642ffd939555bdb7e4aed48289ab1a",
    "revision": "e08d095fb18810cf050cd48e7a47c3d05317f51f",
    "turns": [
      {
        "question": "Audit build 42 for the 2024-legacy client. Does the response meet its contract?",
        "answer": "PASS for 2024-legacy. Receipt e45742b8-b22a-4d75-b48d-81e32850677a served 2024-legacy with {\"duration_ms\":12500,\"duration_s\":12.5}.",
        "version": "2024-legacy",
        "served": "2024-legacy",
        "origin": "e45742b8-b22a-4d75-b48d-81e32850677a",
        "body": {
          "duration_ms": 12500,
          "duration_s": 12.5
        },
        "trace": "e5d83e9cbdab4fba945ce8df255139a1",
        "hit": false,
        "pass": true,
        "mismatch": false,
        "ms": 27992,
        "tools": [
          "inspect_contract",
          "probe_endpoint",
          "verify_schema"
        ],
        "spans": [
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "a8ddec3430aee043",
            "op": "gen_ai.invoke_agent",
            "start": 1797144763.0223694,
            "end": 1797144791.0104098,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "origin": "e45742b8-b22a-4d75-b48d-81e32850677a",
            "hit": false,
            "userMessage": true
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "af850424a56ddfaa",
            "parent": "a8ddec3430aee043",
            "op": "gen_ai.chat",
            "start": 1797144763.0248876,
            "end": 1797144768.6095538,
            "status": "ok",
            "input": 103,
            "output": 15,
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "userMessage": true
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "9b3689fbd7433bfe",
            "parent": "a8ddec3430aee043",
            "op": "gen_ai.execute_tool",
            "start": 1797144768.6120565,
            "end": 1797144768.612285,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb"
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "889fce4c6aed67ef",
            "parent": "a8ddec3430aee043",
            "op": "gen_ai.chat",
            "start": 1797144768.6126611,
            "end": 1797144778.6177359,
            "status": "ok",
            "input": 105,
            "output": 15,
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "userMessage": true
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "a9d1754eac17cff8",
            "parent": "a8ddec3430aee043",
            "op": "gen_ai.execute_tool",
            "start": 1797144778.6181397,
            "end": 1797144778.6390085,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "origin": "e45742b8-b22a-4d75-b48d-81e32850677a",
            "hit": false
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "ab19f0c2b73ca584",
            "parent": "a9d1754eac17cff8",
            "op": "http.client",
            "start": 1797144778.618468,
            "end": 1797144778.6387503,
            "status": "ok",
            "origin": "e45742b8-b22a-4d75-b48d-81e32850677a"
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "bbd733add141d2f0",
            "parent": "ab19f0c2b73ca584",
            "op": "http.server",
            "start": 1797144778.6302514,
            "end": 1797144778.6377304,
            "status": "ok",
            "origin": "e45742b8-b22a-4d75-b48d-81e32850677a"
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "86f20160c21e47cd",
            "parent": "bbd733add141d2f0",
            "op": "serialize",
            "start": 1797144778.6315534,
            "end": 1797144778.6325731,
            "status": "ok",
            "origin": "e45742b8-b22a-4d75-b48d-81e32850677a"
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "aeb7d4aac904bde1",
            "parent": "a8ddec3430aee043",
            "op": "gen_ai.chat",
            "start": 1797144778.6400113,
            "end": 1797144791.0096917,
            "status": "ok",
            "input": 176,
            "output": 15,
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "userMessage": true
          },
          {
            "trace": "e5d83e9cbdab4fba945ce8df255139a1",
            "id": "ab4a729dcd81ee48",
            "parent": "a8ddec3430aee043",
            "op": "gen_ai.execute_tool",
            "start": 1797144791.0101004,
            "end": 1797144791.0103424,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "origin": "e45742b8-b22a-4d75-b48d-81e32850677a",
            "hit": false
          }
        ]
      },
      {
        "question": "Audit build 42 for the 2026-current client. Does the response meet its contract?",
        "answer": "PASS for 2026-current. Receipt 445d5a0d-f74f-46a1-8ab5-1b7bdf777217 served 2026-current with {\"duration_ms\":12500}.",
        "version": "2026-current",
        "served": "2026-current",
        "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217",
        "body": {
          "duration_ms": 12500
        },
        "trace": "762e7cd623e6485aa37a208dff1546f0",
        "hit": false,
        "pass": true,
        "mismatch": false,
        "ms": 23790,
        "tools": [
          "inspect_contract",
          "probe_endpoint",
          "verify_schema"
        ],
        "spans": [
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "afa4ef66f80b8837",
            "op": "gen_ai.invoke_agent",
            "start": 1797144791.0112019,
            "end": 1797144814.8005168,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217",
            "hit": false,
            "userMessage": true
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "b1a9c0927225793a",
            "parent": "afa4ef66f80b8837",
            "op": "gen_ai.chat",
            "start": 1797144791.0114095,
            "end": 1797144796.9587224,
            "status": "ok",
            "input": 101,
            "output": 15,
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "userMessage": true
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "86a0df51e4337cce",
            "parent": "afa4ef66f80b8837",
            "op": "gen_ai.execute_tool",
            "start": 1797144796.959301,
            "end": 1797144796.9594064,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb"
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "ada4c4dc5aa53564",
            "parent": "afa4ef66f80b8837",
            "op": "gen_ai.chat",
            "start": 1797144796.9598775,
            "end": 1797144803.5286899,
            "status": "ok",
            "input": 100,
            "output": 15,
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "userMessage": true
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "af7238537446defe",
            "parent": "afa4ef66f80b8837",
            "op": "gen_ai.execute_tool",
            "start": 1797144803.528983,
            "end": 1797144803.5345051,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217",
            "hit": false
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "9dd7e8036a99b0b9",
            "parent": "af7238537446defe",
            "op": "http.client",
            "start": 1797144803.529206,
            "end": 1797144803.5340657,
            "status": "ok",
            "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217"
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "b26910560a615b49",
            "parent": "9dd7e8036a99b0b9",
            "op": "http.server",
            "start": 1797144803.5319145,
            "end": 1797144803.5329952,
            "status": "ok",
            "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217"
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "934a55a06df2f693",
            "parent": "b26910560a615b49",
            "op": "serialize",
            "start": 1797144803.5321114,
            "end": 1797144803.5323443,
            "status": "ok",
            "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217"
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "8543c4df2250cf6e",
            "parent": "afa4ef66f80b8837",
            "op": "gen_ai.chat",
            "start": 1797144803.5355346,
            "end": 1797144814.7999961,
            "status": "ok",
            "input": 161,
            "output": 15,
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "userMessage": true
          },
          {
            "trace": "762e7cd623e6485aa37a208dff1546f0",
            "id": "9780c805d55395c1",
            "parent": "afa4ef66f80b8837",
            "op": "gen_ai.execute_tool",
            "start": 1797144814.800292,
            "end": 1797144814.800375,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217",
            "hit": false
          }
        ]
      },
      {
        "question": "Which observed response justifies the last verdict?",
        "answer": "PASS for 2026-current. Receipt 445d5a0d-f74f-46a1-8ab5-1b7bdf777217 served 2026-current with {\"duration_ms\":12500}.",
        "version": "2026-current",
        "served": "2026-current",
        "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217",
        "body": {
          "duration_ms": 12500
        },
        "trace": "c77e3fca16254f5c9a67b23eb2425673",
        "hit": false,
        "pass": true,
        "mismatch": false,
        "ms": 6139,
        "tools": [
          "verify_schema"
        ],
        "spans": [
          {
            "trace": "c77e3fca16254f5c9a67b23eb2425673",
            "id": "83d7eead7d1511c7",
            "op": "gen_ai.invoke_agent",
            "start": 1797144814.8007874,
            "end": 1797144820.9394217,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217",
            "hit": false,
            "userMessage": true
          },
          {
            "trace": "c77e3fca16254f5c9a67b23eb2425673",
            "id": "a2beeee5b4acfed2",
            "parent": "83d7eead7d1511c7",
            "op": "gen_ai.chat",
            "start": 1797144814.8008976,
            "end": 1797144820.9383664,
            "status": "ok",
            "input": 144,
            "output": 10,
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "userMessage": true
          },
          {
            "trace": "c77e3fca16254f5c9a67b23eb2425673",
            "id": "97a2db6dd69f520a",
            "parent": "83d7eead7d1511c7",
            "op": "gen_ai.execute_tool",
            "start": 1797144820.9389484,
            "end": 1797144820.9391441,
            "status": "ok",
            "conversation": "a96e4b68-ae0d-4903-9417-89256e2dc1fb",
            "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217",
            "hit": false
          }
        ]
      }
    ],
    "ledger": [
      {
        "origin": "e45742b8-b22a-4d75-b48d-81e32850677a",
        "version": "2024-legacy",
        "body": {
          "duration_ms": 12500,
          "duration_s": 12.5
        },
        "trace": "e5d83e9cbdab4fba945ce8df255139a1"
      },
      {
        "origin": "445d5a0d-f74f-46a1-8ab5-1b7bdf777217",
        "version": "2026-current",
        "body": {
          "duration_ms": 12500
        },
        "trace": "762e7cd623e6485aa37a208dff1546f0"
      }
    ]
  }
]
