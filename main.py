import subprocess
from flask import Flask, request, jsonify
from flask_cors import CORS

app = Flask(__name__)
CORS(app)

MODEL = "opencode/deepseek-v4.1-flash-free"

def run_opencode(prompt, modelName, doneMessage):
  cmd = [
    "opencode",
    "run",
    prompt,
    "--model",
    MODEL,
    "--title",
    modelName
  ]

  try:
    result = subprocess.run(cmd, capture_output=True, text=True, check=True)
  except subprocess.CalledProcessError as e:
    print(e.stderr)
    return jsonify(ok=False, message="ごめん、うまくいかなかった…"), 500

  print(result.stdout)
  # フロント(tools.ts)がこの message をスティーブに喋らせる
  return jsonify(ok=True, message=doneMessage), 200

@app.route("/makeModel")
def makeModel():
  modelName = str(request.args.get("name"))
  prompt = "/home/ptsorange/app/webxr-steve/src/models/ に" + modelName + ".tsファイルを作り、three.jsで" + str(request.args.get("prompt")) + "を一つのモデルでモデリングしてほしいです。"
  return run_opencode(prompt, modelName, "できたよ!")

@app.route("/modifyModel")
def modify_model():
  modelName = str(request.args.get("name"))
  prompt = "/home/ptsorange/app/webxr-steve/src/models/" + modelName + ".tsのモデルを修正してほしいです。修正内容:" + str(request.args.get("prompt"))
  return run_opencode(prompt, modelName, "できたよ!")

if __name__ == "__main__":
  app.run(host="0.0.0.0", port=5000, debug=True)
